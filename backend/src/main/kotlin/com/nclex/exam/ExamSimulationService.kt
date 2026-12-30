package com.nclex.exam

import com.nclex.model.ExamSession
import com.nclex.model.ExamStatus
import com.nclex.model.GeneratedQuestion
import com.nclex.model.QuestionAttempt
import com.nclex.question.GeneratedQuestionResponse
import com.nclex.question.QuestionBankService
import com.nclex.question.QuestionGenerationService
import com.nclex.question.WrongAnswerFlagger
import com.nclex.question.toResponse
import com.nclex.repository.ExamSessionRepository
import com.nclex.repository.GeneratedQuestionRepository
import com.nclex.repository.QuestionAttemptRepository
import com.nclex.repository.UserStatsRepository
import com.nclex.stats.ReadinessUpdater
import com.nclex.stats.topicNames
import com.nclex.audit.AuditLogger
import com.nclex.exception.ConflictException
import com.nclex.exception.ExternalServiceException
import com.nclex.exception.ForbiddenException
import com.nclex.exception.NotFoundException
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Duration
import java.time.Instant
import java.util.UUID
import kotlin.math.max
import kotlin.math.min
import kotlin.random.Random

/**
 * CAT (Computerized Adaptive Testing) exam simulation.
 *
 * Mirrors the NCLEX-RN algorithm:
 * - 85 to 150 questions
 * - Difficulty adjusts based on performance
 * - Pass/fail decision based on 95% confidence interval
 * - 5-hour time limit
 * - Weighted question selection from weak topics
 */
@Service
class ExamSimulationService(
    private val examSessionRepository: ExamSessionRepository,
    private val userStatsRepository: UserStatsRepository,
    private val auditLogger: AuditLogger,
    private val questionBankService: QuestionBankService,
    private val generatedQuestionRepository: GeneratedQuestionRepository,
    private val questionAttemptRepository: QuestionAttemptRepository,
    private val readinessUpdater: ReadinessUpdater,
    private val wrongAnswerFlagger: WrongAnswerFlagger
) {
    private val logger = LoggerFactory.getLogger(javaClass)

    companion object {
        const val MIN_QUESTIONS = 85
        const val MAX_QUESTIONS = 150
        const val TIME_LIMIT_MINUTES = 300 // 5 hours
        const val PASSING_STANDARD = 0.0 // logit = 0.0 is the pass line
        const val CONFIDENCE_THRESHOLD = 0.95
        const val INITIAL_DIFFICULTY = 0.5
        const val DIFFICULTY_STEP_UP = 0.05
        const val DIFFICULTY_STEP_DOWN = 0.05
        const val MIN_DIFFICULTY = 0.1
        const val MAX_DIFFICULTY = 0.95

        // Pages opened before the update read a missing key as a fail. Remove once they're gone.
        private val OLD_PAGE_FIELDS = mapOf<String, Any?>("passPrediction" to null, "confidenceLevel" to null)

        // NCLEX-RN client needs category distribution
        val TOPIC_DISTRIBUTION = mapOf(
            "Management of Care" to 0.21,
            "Safety and Infection Control" to 0.12,
            "Health Promotion and Maintenance" to 0.09,
            "Psychosocial Integrity" to 0.09,
            "Basic Care and Comfort" to 0.09,
            "Pharmacological and Parenteral Therapies" to 0.16,
            "Reduction of Risk Potential" to 0.12,
            "Physiological Adaptation" to 0.12
        )

        private const val PHARMACOLOGY = "Pharmacological and Parenteral Therapies"

        // Dosage calculations only belong under pharmacology.
        val PHARMACOLOGY_TYPE_WEIGHTS = mapOf("mc" to 0.55, "sata" to 0.25, "dosage" to 0.20)
        val DEFAULT_TYPE_WEIGHTS = mapOf("mc" to 0.70, "sata" to 0.30)
    }

    // ── Start Exam ───────────────────────────────────────────────

    /** A null [questionCount] gives an adaptive exam. */
    @Transactional
    fun startExam(userId: UUID, questionCount: Int? = null): ExamSession {
        val session = ExamSession(
            userId = userId,
            status = ExamStatus.IN_PROGRESS,
            currentDifficulty = INITIAL_DIFFICULTY,
            timeLimitMinutes = TIME_LIMIT_MINUTES,
            questionCount = questionCount
        )
        val saved = examSessionRepository.save(session)

        auditLogger.logUserAction(
            eventType = "EXAM_STARTED",
            userId = userId,
            metadata = mapOf("sessionId" to saved.id.toString())
        )

        return saved
    }

    /**
     * Ends every exam in progress except [sessionId]. Called once that one has a question, so a
     * failed start costs nothing.
     */
    @Transactional
    fun endOtherExams(userId: UUID, sessionId: UUID) {
        val open = examSessionRepository.findAllByUserIdAndStatusForUpdate(userId, ExamStatus.IN_PROGRESS)
        // Another start ended this one first; ending the rest would leave no exam at all.
        if (open.none { it.id == sessionId }) return

        open.filter { it.id != sessionId }.forEach {
            // One that ran out of time has a result the student should keep.
            if (isPastTimeLimit(it) && it.totalQuestions > 0) {
                finishExam(userId, it.id, ExamStatus.TIMED_OUT)
            } else {
                it.status = ExamStatus.ABANDONED
                it.currentQuestionId = null
                it.completedAt = Instant.now()
                it.updatedAt = Instant.now()
                examSessionRepository.save(it)
            }
        }
    }

    // ── Submit Answer ────────────────────────────────────────────

    /**
     * Grades and saves the answer. The next question is left to the caller, to be fetched after
     * this transaction commits: the bank may call Claude, which must not hold a DB connection.
     * Returns the full results if the answer ended the exam (examContinues = false).
     */
    @Transactional
    fun submitAnswer(userId: UUID, sessionId: UUID, request: AnswerRequest): Map<String, Any?> {
        // Locked so that two submissions of one question cannot both be graded.
        val session = lockSessionForUser(userId, sessionId)
        if (session.status != ExamStatus.IN_PROGRESS) throw ConflictException("Exam is not in progress")

        // Check time limit
        val elapsed = elapsedSeconds(session)
        if (isPastTimeLimit(session, elapsed)) {
            return finishExam(userId, sessionId, ExamStatus.TIMED_OUT)
        }

        // A repeat of a submission whose response was lost must not count twice.
        val current = session.currentQuestionId
        val isStale = if (current != null) {
            current.toString() != request.questionId
        } else {
            session.questionHistory.any { it["questionId"] == request.questionId }
        }
        if (isStale) throw ConflictException("That question is no longer the current one")

        val servedQuestion = lookupServedQuestion(request.questionId)
            ?: throw ConflictException("That question is no longer available")
        val isCorrect = gradeAnswer(servedQuestion, request.selectedAnswers)

        questionAttemptRepository.save(
            QuestionAttempt(
                userId = userId,
                questionId = servedQuestion.id,
                correct = isCorrect,
                source = "exam"
            )
        )
        if (!isCorrect) wrongAnswerFlagger.flag(userId, servedQuestion)

        // Only the id is stored; results look the content up in the bank.
        // The step is kept too, so that the results don't depend on the row staying in the bank.
        val historyEntry = listOfNotNull(servedQuestion.ncjmmStep?.let { "ncjmmStep" to it }).toMap() + mapOf(
            "questionId" to request.questionId,
            "selectedAnswers" to request.selectedAnswers,
            "correct" to isCorrect,
            "difficulty" to shownDifficulty(session, servedQuestion.difficulty),
            "timeSpentSeconds" to request.timeSpentSeconds,
            "timestamp" to Instant.now().toString()
        )
        session.questionHistory = session.questionHistory + historyEntry
        session.totalQuestions = session.questionHistory.size
        session.currentQuestionId = null
        session.elapsedSeconds = elapsed

        if (isCorrect) {
            session.correctCount++
            session.currentDifficulty = min(MAX_DIFFICULTY, session.currentDifficulty + DIFFICULTY_STEP_UP)
        } else {
            session.currentDifficulty = max(MIN_DIFFICULTY, session.currentDifficulty - DIFFICULTY_STEP_DOWN)
        }

        val topic = canonicalTopic(servedQuestion.topic)
        session.topicBreakdown = updateTopicBreakdown(session.topicBreakdown, topic, isCorrect)
        session.updatedAt = Instant.now()

        // Check CAT termination rules
        val catDecision = evaluateCATRules(session)
        if (catDecision != null) {
            return finishExam(userId, sessionId, ExamStatus.COMPLETED, catDecision)
        }

        examSessionRepository.save(session)

        return mapOf(
            "correct" to isCorrect,
            "questionsAnswered" to session.totalQuestions,
            "currentDifficulty" to session.currentDifficulty,
            "elapsedSeconds" to elapsed,
            "examContinues" to true
        )
    }

    /** Not transactional, for the same reason as [getNextQuestion]. */
    fun getNextQuestionForSession(userId: UUID, sessionId: UUID): Map<String, Any> {
        val session = getSessionForUser(userId, sessionId)
        return getNextQuestion(session)
    }

    /**
     * Removes an exam that never got its first question. False if it was kept, for instance
     * because another request has given it one.
     */
    @Transactional
    fun discardExam(userId: UUID, sessionId: UUID): Boolean {
        val session = lockSessionForUser(userId, sessionId)
        val unused = session.status == ExamStatus.IN_PROGRESS &&
            session.totalQuestions == 0 && session.currentQuestionId == null
        if (unused) examSessionRepository.delete(session)
        return unused
    }

    // ── Finish Exam ──────────────────────────────────────────────

    /** The student's own finish. */
    @Transactional
    fun finishExam(userId: UUID, sessionId: UUID): Map<String, Any?> {
        val session = lockSessionForUser(userId, sessionId)
        val status = if (isPastTimeLimit(session)) ExamStatus.TIMED_OUT else ExamStatus.COMPLETED
        return finishExam(userId, sessionId, status)
    }

    /** Ends the exam. One that has already ended is returned unchanged. */
    @Transactional
    fun finishExam(
        userId: UUID,
        sessionId: UUID,
        status: ExamStatus,
        catDecision: Boolean? = null
    ): Map<String, Any?> {
        val session = lockSessionForUser(userId, sessionId)
        if (session.status != ExamStatus.IN_PROGRESS) return buildExamResults(session)

        session.status = status
        session.currentQuestionId = null
        if (status == ExamStatus.TIMED_OUT) {
            // It may only be opened days later, but it ended when the time ran out.
            val limit = timeLimitSeconds(session)
            session.elapsedSeconds = min(elapsedSeconds(session), limit)
            session.completedAt = session.startedAt.plusSeconds(limit)
        } else {
            session.elapsedSeconds = elapsedSeconds(session)
            session.completedAt = Instant.now()
        }
        session.updatedAt = Instant.now()

        // Too few answers to predict from.
        // The prediction and confidence are saved and audited, but not sent to students.
        val enoughAnswers = session.totalQuestions >= MIN_QUESTIONS
        val passPrediction = if (enoughAnswers) catDecision ?: calculatePassPrediction(session) else null
        session.passPrediction = passPrediction
        session.confidenceLevel = if (enoughAnswers) calculateConfidence(session) else null

        examSessionRepository.save(session)
        readinessUpdater.recordExam(userId)

        val results = buildExamResults(session)

        auditLogger.logUserAction(
            eventType = "EXAM_COMPLETED",
            userId = userId,
            metadata = buildMap {
                put("sessionId", sessionId.toString())
                put("status", status.name)
                put("totalQuestions", session.totalQuestions)
                put("correctCount", session.correctCount)
                passPrediction?.let { put("passPrediction", it) }
                put("elapsedSeconds", session.elapsedSeconds)
            }
        )

        return results
    }

    // ── Get Exam State ───────────────────────────────────────────

    fun getExamState(userId: UUID, sessionId: UUID): Map<String, Any?> {
        val session = getSessionForUser(userId, sessionId)
        val elapsed = elapsedSeconds(session)

        val result = mutableMapOf<String, Any?>(
            "sessionId" to session.id,
            "status" to session.status.name,
            "totalQuestions" to session.totalQuestions,
            "correctCount" to session.correctCount,
            "currentDifficulty" to session.currentDifficulty,
            "elapsedSeconds" to elapsed,
            "timeLimitMinutes" to session.timeLimitMinutes,
            "startedAt" to session.startedAt.toString(),
            "questionCount" to session.questionCount
        )

        if (session.status == ExamStatus.IN_PROGRESS) {
            var expired = isPastTimeLimit(session, elapsed)
            if (!expired) {
                val question = try {
                    getNextQuestion(session)
                } catch (e: ExternalServiceException) {
                    // The exam can still be opened, and ended.
                    logger.warn("No next question for exam {}: {}", sessionId, e.message)
                    null
                }
                // Generating the question can take long enough for the clock to matter.
                val readyElapsed = elapsedSeconds(session)
                result["elapsedSeconds"] = readyElapsed
                expired = isPastTimeLimit(session, readyElapsed)
                if (!expired) result["nextQuestion"] = question
            }
            result["expired"] = expired
        } else {
            result.putAll(buildExamResults(session))
        }

        return result
    }

    /** What the start screen needs to offer a resume. Never generates a question. */
    fun getCurrentExam(userId: UUID): Map<String, Any?> {
        val none = mapOf<String, Any?>("exam" to null)
        val session = examSessionRepository
            .findFirstByUserIdAndStatusOrderByCreatedAtDesc(userId, ExamStatus.IN_PROGRESS)
            ?: return none
        val elapsed = elapsedSeconds(session)
        val expired = isPastTimeLimit(session, elapsed)
        // Out of time with nothing answered leaves nothing to resume or to show.
        if (expired && session.totalQuestions == 0) return none

        return mapOf(
            "exam" to mapOf(
                "sessionId" to session.id,
                "status" to session.status.name,
                "questionsAnswered" to session.totalQuestions,
                "elapsedSeconds" to elapsed,
                "timeLimitMinutes" to session.timeLimitMinutes,
                "startedAt" to session.startedAt.toString(),
                "questionCount" to session.questionCount,
                "expired" to expired
            )
        )
    }

    fun getExamHistory(userId: UUID): List<Map<String, Any?>> {
        return examSessionRepository.findByUserIdOrderByCreatedAtDesc(userId).map { session ->
            mapOf(
                "sessionId" to session.id,
                "status" to session.status.name,
                "totalQuestions" to session.totalQuestions,
                "correctCount" to session.correctCount,
                "startedAt" to session.startedAt.toString(),
                "completedAt" to (session.completedAt?.toString() ?: ""),
                "elapsedSeconds" to session.elapsedSeconds
            ) + OLD_PAGE_FIELDS
        }
    }

    // ── Question Generation ──────────────────────────────────────

    /**
     * The question the exam is waiting on, choosing and recording one if there is none. Not
     * transactional: the bank may call Claude.
     */
    fun getNextQuestion(session: ExamSession): Map<String, Any> {
        recordedQuestion(session)?.let { return it }

        val topic = selectTopicForQuestion(session)
        val difficulty = toBankDifficulty(session.currentDifficulty)
        val served = questionBankService.getQuestions(
            topic = topic,
            questionType = selectQuestionType(topic),
            difficulty = difficulty,
            userId = session.userId,
            count = 1
        ).firstOrNull()
            ?: questionBankService.findFallbackQuestion(TOPIC_DISTRIBUTION.keys, topic, difficulty, session.userId)
            ?: throw ExternalServiceException("The next question couldn't be loaded. Please try again.")

        val questionId = UUID.fromString(served.id)
        val recorded = examSessionRepository.recordCurrentQuestion(
            session.id, questionId, session.totalQuestions, Instant.now()
        )
        if (recorded == 0) return questionRecordedElsewhere(session)
        session.currentQuestionId = questionId
        return questionView(served, session)
    }

    private fun recordedQuestion(session: ExamSession): Map<String, Any>? {
        val id = session.currentQuestionId ?: return null
        val question = generatedQuestionRepository.findById(id).orElse(null) ?: return null
        if (question.pulledAt != null) {
            // Cleared so that another can be recorded in its place.
            examSessionRepository.clearCurrentQuestion(session.id, id, Instant.now())
            session.currentQuestionId = null
            return null
        }
        return questionView(question.toResponse(), session)
    }

    /** Another request got there first: serve its question, so both show the same one. */
    private fun questionRecordedElsewhere(chosenFor: ExamSession): Map<String, Any> {
        val latest = getSessionForUser(chosenFor.userId, chosenFor.id)
        val sameQuestionNumber = latest.status == ExamStatus.IN_PROGRESS &&
            latest.totalQuestions == chosenFor.totalQuestions
        return (if (sameQuestionNumber) recordedQuestion(latest) else null)
            ?: throw ConflictException("The exam has moved on")
    }

    private fun questionView(question: GeneratedQuestionResponse, session: ExamSession): Map<String, Any> {
        val difficulty = shownDifficulty(session, question.difficulty)
        val isDosage = question.type == "dosage"
        val view = mapOf(
            "questionId" to question.id,
            "questionNumber" to session.totalQuestions + 1,
            "topic" to canonicalTopic(question.topic),
            "difficulty" to difficulty,
            "difficultyLabel" to getDifficultyLabel(difficulty),
            "stem" to question.stem,
            // A typed answer has no options, and any stored with it could give it away.
            "options" to if (isDosage) emptyList() else question.options.map { mapOf("id" to it.id, "text" to it.text) },
            "type" to question.type.uppercase(),
            "ncjmmStep" to question.ncjmmStep,
            "maxQuestions" to (session.questionCount ?: MAX_QUESTIONS),
            "minQuestions" to (session.questionCount ?: MIN_QUESTIONS)
        )
        // Only the unit: the rest of the calculation is the answer.
        return if (isDosage) view + ("unit" to (question.calculation?.unit ?: "")) else view
    }

    /** The exam's level, unless the question served is from another bank difficulty. */
    private fun shownDifficulty(session: ExamSession, bankDifficulty: String): Double {
        if (bankDifficulty == toBankDifficulty(session.currentDifficulty)) return session.currentDifficulty
        return when (bankDifficulty) {
            "hard" -> 0.7
            "easy" -> 0.2
            else -> 0.5
        }
    }

    /**
     * Maps the CAT algorithm's continuous 0.1-0.95 difficulty scale onto the bank's
     * three-bucket VARCHAR difficulty ("easy"/"medium"/"hard") — the granularity
     * generated_questions/QuestionGenerationService actually use (and the dimension
     * idx_generated_questions_bank_lookup is keyed on for equality). Buckets mirror
     * getDifficultyLabel's thresholds collapsed from five labels to three bank values.
     */
    private fun toBankDifficulty(difficulty: Double): String = when {
        difficulty >= 0.65 -> "hard"
        difficulty >= 0.35 -> "medium"
        else -> "easy"
    }

    // ── CAT Algorithm ────────────────────────────────────────────

    /**
     * Evaluate CAT termination rules. An exam of a chosen length ends at that length and no sooner.
     * An adaptive one:
     * 1. Maximum questions reached (150) → decide on the final ability estimate
     * 2. Confidence interval rule: if 95% CI is entirely above or below pass line
     * 3. Minimum questions (85) must be reached before confidence rule applies
     */
    private fun evaluateCATRules(session: ExamSession): Boolean? {
        val totalAnswered = session.totalQuestions

        session.questionCount?.let {
            return if (totalAnswered >= it) calculatePassPrediction(session) else null
        }

        // Rule 1: Max questions reached
        if (totalAnswered >= MAX_QUESTIONS) {
            val result = calculatePassPrediction(session)
            logger.debug("CAT: max questions reached ({}), pass={}", totalAnswered, result)
            return result
        }

        // Rule 2: Minimum not yet reached
        if (totalAnswered < MIN_QUESTIONS) {
            logger.debug("CAT: below minimum ({}/{}), continuing", totalAnswered, MIN_QUESTIONS)
            return null // continue
        }

        // Rule 3: Confidence interval check
        val abilityEstimate = estimateAbility(session)
        val standardError = calculateStandardError(session)
        val lowerBound = abilityEstimate - 1.96 * standardError
        val upperBound = abilityEstimate + 1.96 * standardError

        logger.debug("CAT: q={} ability={} SE={} CI=[{}, {}] passing={}",
            totalAnswered, String.format("%.3f", abilityEstimate), String.format("%.3f", standardError),
            String.format("%.3f", lowerBound), String.format("%.3f", upperBound), PASSING_STANDARD)

        // If entire CI is above passing standard → pass
        if (lowerBound > PASSING_STANDARD) {
            logger.debug("CAT: lower bound {} > passing standard {}, PASS", String.format("%.3f", lowerBound), PASSING_STANDARD)
            return true
        }
        // If entire CI is below passing standard → fail
        if (upperBound < PASSING_STANDARD) {
            logger.debug("CAT: upper bound {} < passing standard {}, FAIL", String.format("%.3f", upperBound), PASSING_STANDARD)
            return false
        }

        logger.debug("CAT: CI straddles passing standard, continuing")
        return null // continue testing
    }

    /** Kept off 0 and 1, where the logit is infinite; one half before any answer. */
    private fun proportionCorrect(session: ExamSession): Double {
        if (session.totalQuestions == 0) return 0.5
        val proportion = session.correctCount.toDouble() / session.totalQuestions
        return max(0.01, min(0.99, proportion))
    }

    private fun estimateAbility(session: ExamSession): Double {
        // Simple ability estimate based on proportion correct at given difficulties
        val p = proportionCorrect(session)
        // Convert to logit scale
        return Math.log(p / (1 - p))
    }

    private fun calculateStandardError(session: ExamSession): Double {
        // Standard error of a logit: 1 / sqrt(n * p * (1 - p))
        val n = max(1, session.totalQuestions)
        val p = proportionCorrect(session)
        return 1.0 / Math.sqrt(n * p * (1 - p))
    }

    private fun calculatePassPrediction(session: ExamSession): Boolean {
        return estimateAbility(session) >= PASSING_STANDARD
    }

    private fun calculateConfidence(session: ExamSession): Double {
        val ability = estimateAbility(session)
        val se = calculateStandardError(session)
        // Distance from pass line in SE units
        val zScore = Math.abs(ability - PASSING_STANDARD) / se
        // Approximate confidence from z-score
        return min(0.99, 0.5 + 0.5 * erf(zScore / Math.sqrt(2.0)))
    }

    // Approximation of the error function
    private fun erf(x: Double): Double {
        val t = 1.0 / (1.0 + 0.3275911 * Math.abs(x))
        val poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))))
        val result = 1.0 - poly * Math.exp(-x * x)
        return if (x >= 0) result else -result
    }

    // ── Topic Selection (weighted by weakness) ───────────────────

    @Suppress("UNCHECKED_CAST")
    private fun selectTopicForQuestion(session: ExamSession): String {
        val topics = TOPIC_DISTRIBUTION.keys.toList()
        val breakdown = session.topicBreakdown

        // Weight by: base distribution * weakness factor
        val weights = topics.map { topic ->
            val baseWeight = TOPIC_DISTRIBUTION[topic] ?: 0.1
            val topicData = breakdown[topic] as? Map<String, Any>
            val correct = (topicData?.get("correct") as? Number)?.toDouble() ?: 0.0
            val total = (topicData?.get("total") as? Number)?.toDouble() ?: 0.0

            // Weaker topics get higher weight
            val accuracy = if (total > 0) correct / total else 0.5
            val weaknessFactor = 1.0 - accuracy + 0.3 // ensure minimum selection chance
            baseWeight * weaknessFactor
        }

        // Weighted random selection
        val totalWeight = weights.sum()
        var random = Random.nextDouble() * totalWeight
        for (i in topics.indices) {
            random -= weights[i]
            if (random <= 0) return topics[i]
        }
        return topics.last()
    }

    // ── Type Selection ───────────────────────────────────────────

    internal fun selectQuestionType(topic: String, random: Random = Random.Default): String {
        val weights = if (topic == PHARMACOLOGY) PHARMACOLOGY_TYPE_WEIGHTS else DEFAULT_TYPE_WEIGHTS
        var remaining = random.nextDouble() * weights.values.sum()
        for ((type, weight) in weights) {
            remaining -= weight
            if (remaining < 0) return type
        }
        return weights.keys.last()
    }

    // The bank also has the practice name for a category, and a content-hash collision can serve a
    // row whose topic differs in case, spacing or punctuation.
    private fun canonicalTopic(topic: String): String {
        fun plain(name: String) = name.filter(Char::isLetterOrDigit).lowercase()
        return TOPIC_DISTRIBUTION.keys.firstOrNull { key -> topicNames(key).any { plain(it) == plain(topic) } }
            ?: topic
    }

    @Suppress("UNCHECKED_CAST")
    private fun updateTopicBreakdown(
        breakdown: Map<String, Any>,
        topic: String,
        isCorrect: Boolean
    ): Map<String, Any> {
        val mutable = breakdown.toMutableMap()
        val topicData = (mutable[topic] as? Map<String, Any>)?.toMutableMap() ?: mutableMapOf()
        val correct = ((topicData["correct"] as? Number)?.toInt() ?: 0) + if (isCorrect) 1 else 0
        val total = ((topicData["total"] as? Number)?.toInt() ?: 0) + 1
        topicData["correct"] = correct
        topicData["total"] = total
        topicData["accuracy"] = if (total > 0) correct.toDouble() / total * 100 else 0.0
        mutable[topic] = topicData
        return mutable
    }

    // ── Answer Evaluation ────────────────────────────────────────

    /** Null for an id that is not in the bank. */
    private fun lookupServedQuestion(questionId: String): GeneratedQuestion? {
        val id = runCatching { UUID.fromString(questionId) }.getOrNull() ?: return null
        return generatedQuestionRepository.findById(id).orElse(null)
    }

    // ── Results Builder ──────────────────────────────────────────

    @Suppress("UNCHECKED_CAST")
    private fun buildExamResults(session: ExamSession): Map<String, Any?> {
        val accuracy = if (session.totalQuestions > 0)
            session.correctCount.toDouble() / session.totalQuestions * 100 else 0.0

        // Time analysis
        val questionTimes = session.questionHistory.mapNotNull {
            (it["timeSpentSeconds"] as? Number)?.toInt()
        }
        val avgTimePerQuestion = if (questionTimes.isNotEmpty()) questionTimes.average() else 0.0

        val questionsById = answeredQuestions(session)

        return mapOf(
            "sessionId" to session.id,
            "status" to session.status.name,
            "totalQuestions" to session.totalQuestions,
            "correctCount" to session.correctCount,
            "accuracy" to accuracy,
            "topicBreakdown" to inTestPlanOrder(session.topicBreakdown, session.totalQuestions),
            "stepBreakdown" to stepBreakdown(session, questionsById),
            "elapsedSeconds" to session.elapsedSeconds,
            "timeLimitMinutes" to session.timeLimitMinutes,
            "timeAnalysis" to mapOf(
                "avgTimePerQuestion" to avgTimePerQuestion,
                "totalTimeMinutes" to session.elapsedSeconds / 60.0,
                "remainingMinutes" to max(0, session.timeLimitMinutes * 60L - session.elapsedSeconds) / 60.0
            ),
            "startedAt" to session.startedAt.toString(),
            "completedAt" to (session.completedAt?.toString() ?: ""),
            "examContinues" to false,
            "questionReview" to buildQuestionReview(session, questionsById)
        ) + OLD_PAGE_FIELDS
    }

    /** Stored topics, plus those the exam never reached if that can be told. Unknown topics go last. */
    private fun inTestPlanOrder(breakdown: Map<String, Any>, answered: Int): Map<String, Any> {
        val stored = breakdown.entries.groupBy({ canonicalTopic(it.key) }, { it.key to it.value })
        // Some older exams counted answers that never reached the breakdown: a missing topic may not be unreached.
        val complete = answered > 0 && combinedRow(breakdown.values.toList())["total"] == answered
        val topics = (TOPIC_DISTRIBUTION.keys + stored.keys).filter { complete || it in stored }
        return topics.associateWith { topic ->
            val rows = stored[topic].orEmpty()
            val only = rows.singleOrNull()
            if (only != null && only.first == topic) only.second else combinedRow(rows.map { it.second })
        }
    }

    /** Adds up the counts of one topic's rows. No rows gives an empty one. */
    private fun combinedRow(rows: List<Any>): Map<String, Any> {
        fun sum(field: String) = rows.sumOf { ((it as? Map<*, *>)?.get(field) as? Number)?.toInt() ?: 0 }
        val correct = sum("correct")
        val total = sum("total")
        val accuracy = if (total > 0) correct.toDouble() / total * 100 else 0.0
        return mapOf("correct" to correct, "total" to total, "accuracy" to accuracy)
    }

    /** The bank rows of the answered questions. One deleted since is missing. */
    private fun answeredQuestions(session: ExamSession): Map<UUID, GeneratedQuestion> {
        val questionIds = session.questionHistory
            .mapNotNull { (it["questionId"] as? String) }
            .mapNotNull { runCatching { UUID.fromString(it) }.getOrNull() }
            .distinct()
        if (questionIds.isEmpty()) return emptyMap()
        return generatedQuestionRepository.findAllById(questionIds).associateBy { it.id }
    }

    private fun rowFor(entry: Map<String, Any>, questionsById: Map<UUID, GeneratedQuestion>): GeneratedQuestion? =
        (entry["questionId"] as? String)
            ?.let { runCatching { UUID.fromString(it) }.getOrNull() }
            ?.let { questionsById[it] }

    /**
     * Right answers out of those given, by clinical judgment step. Steps with none are listed only
     * when every answer's step is known.
     */
    private fun stepBreakdown(
        session: ExamSession,
        questionsById: Map<UUID, GeneratedQuestion>
    ): Map<String, Any> {
        val byStep = session.questionHistory.groupBy { entry ->
            // Entries saved before the step was kept go by the bank row.
            (entry["ncjmmStep"] as? String ?: rowFor(entry, questionsById)?.ncjmmStep)
                ?.takeIf { it in QuestionGenerationService.NCJMM_STEPS }
        }
        val known = byStep.filterKeys { it != null }.values.sumOf { it.size }
        val complete = session.totalQuestions > 0 && known == session.totalQuestions

        return QuestionGenerationService.NCJMM_STEPS
            .filter { complete || it in byStep }
            .associateWith { step ->
                val entries = byStep[step].orEmpty()
                mapOf("correct" to entries.count { it["correct"] == true }, "total" to entries.size)
            }
    }

    /**
     * One entry per answered question. An id that is no longer in the bank gets empty content.
     */
    private fun buildQuestionReview(
        session: ExamSession,
        questionsById: Map<UUID, GeneratedQuestion>
    ): List<Map<String, Any>> {
        return session.questionHistory.map { entry ->
            val questionIdStr = entry["questionId"] as? String ?: ""
            val question = rowFor(entry, questionsById)
            val isCorrect = entry["correct"] as? Boolean ?: false
            val notice = question?.let { reviewNotice(it, entry["timestamp"]) } ?: ""
            val withdrawn = notice == "WITHDRAWN"

            mapOf<String, Any>(
                "questionId" to questionIdStr,
                "correct" to isCorrect,
                "stem" to (question?.stem ?: ""),
                "options" to (question?.options?.map {
                    mapOf("id" to (it["id"] as? String ?: ""), "text" to (it["text"] as? String ?: ""))
                } ?: emptyList<Map<String, String>>()),
                "type" to (question?.questionType?.uppercase() ?: ""),
                "selectedAnswers" to selectedAnswers(entry),
                "correctAnswer" to (question?.correctAnswer?.takeUnless { withdrawn } ?: emptyMap<String, Any>()),
                "rationale" to (question?.rationale?.takeUnless { withdrawn } ?: ""),
                "topic" to (question?.topic ?: ""),
                "ncjmmStep" to (question?.ncjmmStep ?: ""),
                "difficulty" to (question?.difficulty ?: ""),
                "notice" to notice
            )
        }
    }

    /** Exams saved before several could be chosen have a single `selectedAnswer`. */
    private fun selectedAnswers(entry: Map<String, Any>): List<String> =
        (entry["selectedAnswers"] as? List<*>)?.filterIsInstance<String>()
            ?: listOfNotNull(entry["selectedAnswer"] as? String)

    /** What to tell the student about a question that has changed since they answered it. */
    private fun reviewNotice(question: GeneratedQuestion, answeredAt: Any?): String {
        if (question.pulledAt != null) return "WITHDRAWN"
        val corrected = question.correctedAt ?: return ""
        val answered = runCatching { Instant.parse(answeredAt as String) }.getOrNull() ?: return ""
        return if (corrected.isAfter(answered)) "CORRECTED" else ""
    }

    // ── Helpers ───────────────────────────────────────────────────

    private fun getSessionForUser(userId: UUID, sessionId: UUID): ExamSession {
        val session = examSessionRepository.findById(sessionId)
            .orElseThrow { NotFoundException("Exam session not found: $sessionId") }
        if (session.userId != userId) throw ForbiddenException("Exam session does not belong to user")
        return session
    }

    private fun lockSessionForUser(userId: UUID, sessionId: UUID): ExamSession {
        val session = examSessionRepository.findByIdForUpdate(sessionId)
            ?: throw NotFoundException("Exam session not found: $sessionId")
        if (session.userId != userId) throw ForbiddenException("Exam session does not belong to user")
        return session
    }

    fun elapsedSeconds(session: ExamSession): Long =
        Duration.between(session.startedAt, Instant.now()).seconds

    fun elapsedSeconds(userId: UUID, sessionId: UUID): Long =
        elapsedSeconds(getSessionForUser(userId, sessionId))

    private fun timeLimitSeconds(session: ExamSession): Long = session.timeLimitMinutes * 60L

    private fun isPastTimeLimit(session: ExamSession, elapsed: Long = elapsedSeconds(session)): Boolean =
        elapsed >= timeLimitSeconds(session)

    private fun getDifficultyLabel(difficulty: Double): String = when {
        difficulty >= 0.8 -> "Very Hard"
        difficulty >= 0.6 -> "Hard"
        difficulty >= 0.4 -> "Medium"
        difficulty >= 0.2 -> "Easy"
        else -> "Very Easy"
    }
}
