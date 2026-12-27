package com.nclex.exam

import com.nclex.model.ExamSession
import com.nclex.model.ExamStatus
import com.nclex.model.GeneratedQuestion
import com.nclex.model.QuestionAttempt
import com.nclex.question.GeneratedQuestionResponse
import com.nclex.question.QuestionBankService
import com.nclex.question.toResponse
import com.nclex.repository.ExamSessionRepository
import com.nclex.repository.GeneratedQuestionRepository
import com.nclex.repository.QuestionAttemptRepository
import com.nclex.repository.UserStatsRepository
import com.nclex.stats.ReadinessUpdater
import com.nclex.audit.AuditLogger
import com.nclex.exception.ConflictException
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
 * - 75 to 145 questions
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
    private val readinessUpdater: ReadinessUpdater
) {
    private val logger = LoggerFactory.getLogger(javaClass)

    companion object {
        const val MIN_QUESTIONS = 75
        const val MAX_QUESTIONS = 145
        const val TIME_LIMIT_MINUTES = 300 // 5 hours
        const val PASSING_STANDARD = 0.0 // logit = 0.0 is the pass line
        const val CONFIDENCE_THRESHOLD = 0.95
        const val INITIAL_DIFFICULTY = 0.5
        const val DIFFICULTY_STEP_UP = 0.05
        const val DIFFICULTY_STEP_DOWN = 0.05
        const val MIN_DIFFICULTY = 0.1
        const val MAX_DIFFICULTY = 0.95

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
    }

    // ── Start Exam ───────────────────────────────────────────────

    @Transactional
    fun startExam(userId: UUID): ExamSession {
        // End any in-progress exam
        examSessionRepository.findAllByUserIdAndStatusForUpdate(userId, ExamStatus.IN_PROGRESS).forEach {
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

        val session = ExamSession(
            userId = userId,
            status = ExamStatus.IN_PROGRESS,
            currentDifficulty = INITIAL_DIFFICULTY,
            timeLimitMinutes = TIME_LIMIT_MINUTES
        )
        val saved = examSessionRepository.save(session)

        auditLogger.logUserAction(
            eventType = "EXAM_STARTED",
            userId = userId,
            metadata = mapOf("sessionId" to saved.id.toString())
        )

        return saved
    }

    // ── Submit Answer ────────────────────────────────────────────

    /**
     * Grades the submitted answer and persists everything (session state, question_attempts,
     * questionHistory) in one short transaction — but does NOT fetch the next question here.
     *
     * Why the split (Architect "Transaction boundaries" finding, applied one level up from
     * QuestionBankService): the response also needs `nextQuestion`, and getNextQuestion() is
     * bank-first but can fall through to a multi-second blocking Claude call on a cold
     * topic/difficulty combo. If that fetch happened inside this @Transactional (as the old
     * "everything in submitAnswer" shape would do once wired to the bank), the LLM round trip
     * would run *inside* the grading transaction, holding a DB connection for its duration
     * under concurrent exam load — exactly the anti-pattern the plan calls out for
     * QuestionBankService's generateQuestion(), just one call frame removed.
     *
     * Shape: (a)/(b) grading reads (lookupServedQuestion, evaluateAnswer — pure DB reads /
     * in-memory comparison, no LLM) + (c) this short @Transactional persists the outcome.
     * The controller calls this, then separately calls getNextQuestion() (non-transactional)
     * to assemble the full response — see ExamSimulationController.submitAnswer.
     *
     * Returns either:
     *   - finishExam's full results map (examContinues = false) if the exam ended as a side
     *     effect of this submission (timeout or CAT termination), or
     *   - a partial "continue" map (examContinues = true, no `nextQuestion` key yet) that
     *     the controller completes by merging in getNextQuestion()'s result.
     */
    @Transactional
    fun submitAnswer(userId: UUID, sessionId: UUID, request: AnswerRequest): Map<String, Any> {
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

        // Real answer-checking: look up the served question's persisted correct_answer
        // JSONB from the bank by request.questionId.
        val servedQuestion = lookupServedQuestion(request.questionId)
        val isCorrect = evaluateAnswer(request, servedQuestion)

        // Record the attempt in question_attempts with source = "exam" so Practice-mode
        // and Exam-mode history stay queryable from one table (plan's "Coordination with
        // issue #22" / DBA normalization). Only possible when the question resolves to a
        // real bank row — bank-shortfall failures can't produce an FK-valid attempt.
        if (servedQuestion != null) {
            questionAttemptRepository.save(
                QuestionAttempt(
                    userId = userId,
                    questionId = servedQuestion.id,
                    correct = isCorrect,
                    source = "exam"
                )
            )
        }

        // Update question history — store questionId as the join key (DBA's normalization
        // instinct: resolve full content from generated_questions when building results,
        // rather than denormalizing stem/options/rationale into questionHistory JSONB twice).
        val historyEntry = mapOf(
            "questionId" to request.questionId,
            "selectedAnswer" to request.selectedAnswer,
            "correct" to isCorrect,
            "difficulty" to session.currentDifficulty,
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

        // A placeholder has no topic to credit.
        if (servedQuestion != null) {
            val topic = canonicalTopic(servedQuestion.topic)
            session.topicBreakdown = updateTopicBreakdown(session.topicBreakdown, topic, isCorrect)
        }
        session.updatedAt = Instant.now()

        // Check CAT termination rules
        val catDecision = evaluateCATRules(session)
        if (catDecision != null) {
            return finishExam(userId, sessionId, ExamStatus.COMPLETED, catDecision)
        }

        examSessionRepository.save(session)

        // Deliberately omits `nextQuestion` — see method doc. The controller fetches it
        // separately (outside this transaction) via getNextQuestionForSession and merges
        // it in, so a cold-bank Claude call never holds this transaction's DB connection.
        return mapOf(
            "correct" to isCorrect,
            "questionsAnswered" to session.totalQuestions,
            "currentDifficulty" to session.currentDifficulty,
            "elapsedSeconds" to elapsed,
            "examContinues" to true
        )
    }

    /**
     * Non-transactional companion to [submitAnswer] — re-fetches the (just-updated) session
     * and returns its next question, bank-first. Called by the controller *after*
     * submitAnswer's transaction has already committed, specifically so a cold-bank Claude
     * call (inside getNextQuestion -> QuestionBankService.getQuestions) never runs while a
     * grading transaction holds a DB connection. See submitAnswer's doc for the full
     * "Transaction boundaries" reasoning.
     */
    fun getNextQuestionForSession(userId: UUID, sessionId: UUID): Map<String, Any> {
        val session = getSessionForUser(userId, sessionId)
        return getNextQuestion(session)
    }

    // ── Finish Exam ──────────────────────────────────────────────

    /** The student's own finish. */
    @Transactional
    fun finishExam(userId: UUID, sessionId: UUID): Map<String, Any> {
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
    ): Map<String, Any> {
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

        // Calculate pass prediction
        val passPrediction = catDecision ?: calculatePassPrediction(session)
        session.passPrediction = passPrediction
        session.confidenceLevel = calculateConfidence(session)

        examSessionRepository.save(session)
        readinessUpdater.recordExam(userId)

        val results = buildExamResults(session)

        auditLogger.logUserAction(
            eventType = "EXAM_COMPLETED",
            userId = userId,
            metadata = mapOf(
                "sessionId" to sessionId.toString(),
                "status" to status.name,
                "totalQuestions" to session.totalQuestions,
                "correctCount" to session.correctCount,
                "passPrediction" to (passPrediction ?: false),
                "elapsedSeconds" to session.elapsedSeconds
            )
        )

        return results
    }

    // ── Get Exam State ───────────────────────────────────────────

    fun getExamState(userId: UUID, sessionId: UUID): Map<String, Any> {
        val session = getSessionForUser(userId, sessionId)
        val elapsed = elapsedSeconds(session)

        val result = mutableMapOf<String, Any>(
            "sessionId" to session.id,
            "status" to session.status.name,
            "totalQuestions" to session.totalQuestions,
            "correctCount" to session.correctCount,
            "currentDifficulty" to session.currentDifficulty,
            "elapsedSeconds" to elapsed,
            "timeLimitMinutes" to session.timeLimitMinutes,
            "startedAt" to session.startedAt.toString()
        )

        if (session.status == ExamStatus.IN_PROGRESS) {
            var expired = isPastTimeLimit(session, elapsed)
            if (!expired) {
                val question = getNextQuestion(session)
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
                "expired" to expired
            )
        )
    }

    fun getExamHistory(userId: UUID): List<Map<String, Any>> {
        return examSessionRepository.findByUserIdOrderByCreatedAtDesc(userId).map { session ->
            mapOf(
                "sessionId" to session.id,
                "status" to session.status.name,
                "totalQuestions" to session.totalQuestions,
                "correctCount" to session.correctCount,
                "passPrediction" to (session.passPrediction ?: false),
                "confidenceLevel" to (session.confidenceLevel ?: 0.0),
                "startedAt" to session.startedAt.toString(),
                "completedAt" to (session.completedAt?.toString() ?: ""),
                "elapsedSeconds" to session.elapsedSeconds
            )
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
        val difficulty = session.currentDifficulty
        val difficultyLabel = getDifficultyLabel(difficulty)
        val questionNumber = session.totalQuestions + 1
        val bankDifficulty = toBankDifficulty(difficulty)

        // Phase 5 / closes #22: pull a real bank-sourced question instead of the
        // "Question N: [topic at difficulty]" placeholder with generic Option A/B/C/D.
        // questionBankService.getQuestions is bank-first (mostly avoids a Claude call once
        // the pool has matured) and persists any freshly-generated shortfall, so the
        // returned id always resolves to a real generated_questions row for evaluateAnswer.
        val served = questionBankService.getQuestions(
            topic = topic,
            questionType = "mc",
            difficulty = bankDifficulty,
            userId = session.userId,
            count = 1
        ).firstOrNull()

        if (served != null) {
            val questionId = UUID.fromString(served.id)
            val recorded = examSessionRepository.recordCurrentQuestion(
                session.id, questionId, session.totalQuestions, Instant.now()
            )
            if (recorded == 0) return questionRecordedElsewhere(session)
            session.currentQuestionId = questionId
            return questionView(served, session)
        }

        // Degrade gracefully if the bank can't serve even one question (e.g. generation
        // failure on a cold topic+difficulty combo with an empty pool) — keeps the exam
        // moving rather than 500ing mid-session. evaluateAnswer/buildQuestionReview both
        // handle a placeholder/unresolvable questionId gracefully (mark wrong, no review content).
        logger.warn("Question bank returned no question for topic='{}' difficulty='{}' — falling back to placeholder", topic, bankDifficulty)
        return mapOf(
            "questionId" to UUID.randomUUID().toString(),
            "questionNumber" to questionNumber,
            "topic" to topic,
            "difficulty" to difficulty,
            "difficultyLabel" to difficultyLabel,
            "stem" to "Question $questionNumber: [$topic at $difficultyLabel difficulty]",
            "options" to listOf(
                mapOf("id" to "A", "text" to "Option A"),
                mapOf("id" to "B", "text" to "Option B"),
                mapOf("id" to "C", "text" to "Option C"),
                mapOf("id" to "D", "text" to "Option D")
            ),
            "type" to "MULTIPLE_CHOICE",
            "maxQuestions" to MAX_QUESTIONS,
            "minQuestions" to MIN_QUESTIONS
        )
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

    private fun questionView(question: GeneratedQuestionResponse, session: ExamSession): Map<String, Any> = mapOf(
        "questionId" to question.id,
        "questionNumber" to session.totalQuestions + 1,
        "topic" to question.topic,
        "difficulty" to session.currentDifficulty,
        "difficultyLabel" to getDifficultyLabel(session.currentDifficulty),
        "stem" to question.stem,
        "options" to question.options.map { mapOf("id" to it.id, "text" to it.text) },
        "type" to question.type.uppercase(),
        "ncjmmStep" to question.ncjmmStep,
        "maxQuestions" to MAX_QUESTIONS,
        "minQuestions" to MIN_QUESTIONS
    )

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
     * Evaluate CAT termination rules:
     * 1. Maximum questions reached (145) → decide based on last difficulty
     * 2. Confidence interval rule: if 95% CI is entirely above or below pass line
     * 3. Minimum questions (75) must be reached before confidence rule applies
     */
    private fun evaluateCATRules(session: ExamSession): Boolean? {
        val totalAnswered = session.totalQuestions

        // Rule 1: Max questions reached
        if (totalAnswered >= MAX_QUESTIONS) {
            val result = session.currentDifficulty >= 0.5
            logger.debug("CAT: max questions reached ({}), difficulty={}, pass={}", totalAnswered, session.currentDifficulty, result)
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

    private fun estimateAbility(session: ExamSession): Double {
        // Simple ability estimate based on proportion correct at given difficulties
        if (session.totalQuestions == 0) return 0.0
        val proportionCorrect = session.correctCount.toDouble() / session.totalQuestions
        // Convert to logit scale
        val p = max(0.01, min(0.99, proportionCorrect))
        return Math.log(p / (1 - p))
    }

    private fun calculateStandardError(session: ExamSession): Double {
        // SE decreases as more questions are answered
        val n = max(1, session.totalQuestions)
        return 1.0 / Math.sqrt(n.toDouble())
    }

    private fun calculatePassPrediction(session: ExamSession): Boolean {
        return estimateAbility(session) > PASSING_STANDARD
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

    // A content-hash collision can serve a row whose topic differs in case, spacing or punctuation.
    private fun canonicalTopic(topic: String): String {
        fun plain(name: String) = name.filter(Char::isLetterOrDigit).lowercase()
        return TOPIC_DISTRIBUTION.keys.firstOrNull { plain(it) == plain(topic) } ?: topic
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

    /**
     * Resolves request.questionId to its persisted generated_questions row, if any.
     * Returns null for placeholder/unresolvable ids (bank-shortfall failure path, or a
     * stale id from a pre-Phase-5 session) — callers must handle that gracefully rather
     * than throwing, so one bad id can't 500 an in-progress timed exam.
     */
    private fun lookupServedQuestion(questionId: String): GeneratedQuestion? {
        val id = runCatching { UUID.fromString(questionId) }.getOrNull() ?: return null
        return generatedQuestionRepository.findById(id).orElse(null)
    }

    /**
     * Real answer-checking (replaces the former Random.nextDouble()-against-a-"simulated
     * student model" placeholder): compares request.selectedAnswer to the served question's
     * persisted correct_answer JSONB, shaped as {"correctOptionIds": [...]} by
     * QuestionBankService.buildCorrectAnswer — the same shape the frontend's
     * scoreMC/scoreSATA interpret. Exam questions are served as single-select "mc"
     * (selectedAnswer is one option id), so "correct" means that id is among the
     * correct option ids.
     *
     * If the question can't be resolved (bank-shortfall/placeholder path), the answer
     * cannot be verified — count it as incorrect rather than guessing randomly, since a
     * wrong default that's at least *deterministic* and auditable beats reintroducing
     * the residual-randomization smell the plan called out.
     */
    @Suppress("UNCHECKED_CAST")
    private fun evaluateAnswer(request: AnswerRequest, servedQuestion: GeneratedQuestion?): Boolean {
        if (servedQuestion == null) {
            logger.warn("evaluateAnswer: could not resolve questionId='{}' to a bank row — marking incorrect", request.questionId)
            return false
        }
        val correctOptionIds = (servedQuestion.correctAnswer["correctOptionIds"] as? List<*>)
            ?.mapNotNull { it as? String }
            ?: emptyList()
        return correctOptionIds.contains(request.selectedAnswer)
    }

    // ── Results Builder ──────────────────────────────────────────

    @Suppress("UNCHECKED_CAST")
    private fun buildExamResults(session: ExamSession): Map<String, Any> {
        val accuracy = if (session.totalQuestions > 0)
            session.correctCount.toDouble() / session.totalQuestions * 100 else 0.0

        // Time analysis
        val questionTimes = session.questionHistory.mapNotNull {
            (it["timeSpentSeconds"] as? Number)?.toInt()
        }
        val avgTimePerQuestion = if (questionTimes.isNotEmpty()) questionTimes.average() else 0.0

        // Difficulty trend
        val difficulties = session.questionHistory.mapNotNull {
            (it["difficulty"] as? Number)?.toDouble()
        }
        val avgDifficulty = if (difficulties.isNotEmpty()) difficulties.average() else INITIAL_DIFFICULTY
        val finalDifficulty = difficulties.lastOrNull() ?: INITIAL_DIFFICULTY

        return mapOf(
            "sessionId" to session.id,
            "status" to session.status.name,
            "passPrediction" to (session.passPrediction ?: false),
            "confidenceLevel" to (session.confidenceLevel ?: 0.0),
            "totalQuestions" to session.totalQuestions,
            "correctCount" to session.correctCount,
            "accuracy" to accuracy,
            "topicBreakdown" to session.topicBreakdown,
            "elapsedSeconds" to session.elapsedSeconds,
            "timeLimitMinutes" to session.timeLimitMinutes,
            "timeAnalysis" to mapOf(
                "avgTimePerQuestion" to avgTimePerQuestion,
                "totalTimeMinutes" to session.elapsedSeconds / 60.0,
                "remainingMinutes" to max(0, session.timeLimitMinutes * 60L - session.elapsedSeconds) / 60.0
            ),
            "difficultyAnalysis" to mapOf(
                "initial" to INITIAL_DIFFICULTY,
                "average" to avgDifficulty,
                "final" to finalDifficulty,
                "trend" to if (finalDifficulty > avgDifficulty) "increasing" else "decreasing"
            ),
            "startedAt" to session.startedAt.toString(),
            "completedAt" to (session.completedAt?.toString() ?: ""),
            "examContinues" to false,
            "questionReview" to buildQuestionReview(session)
        )
    }

    /**
     * One entry per answered question for the post-exam "Review Answers" screen — closes
     * out #22's acceptance criteria (✓/✗, stem, selected vs. correct answer, rationale for
     * misses, topic/NCJMM badges). Per the DBA's normalization instinct: questionHistory
     * stores only `questionId` as a join key, so full content (stem/options/rationale/
     * correctAnswer/ncjmmStep) is resolved here from generated_questions in one batch fetch
     * — avoiding the same content living (and drifting) in two places.
     *
     * Entries whose questionId doesn't resolve to a bank row (bank-shortfall/placeholder
     * path) degrade gracefully — empty stem/options/rationale/correctAnswer — exactly as
     * QuestionReviewEntry's frontend consumer (QuestionReviewRow) is documented to expect.
     */
    @Suppress("UNCHECKED_CAST")
    private fun buildQuestionReview(session: ExamSession): List<Map<String, Any>> {
        val questionIds = session.questionHistory
            .mapNotNull { (it["questionId"] as? String) }
            .mapNotNull { runCatching { UUID.fromString(it) }.getOrNull() }
            .distinct()
        val questionsById = if (questionIds.isNotEmpty()) {
            generatedQuestionRepository.findAllById(questionIds).associateBy { it.id }
        } else {
            emptyMap()
        }

        return session.questionHistory.map { entry ->
            val questionIdStr = entry["questionId"] as? String ?: ""
            val question = questionIdStr.let { idStr ->
                runCatching { UUID.fromString(idStr) }.getOrNull()?.let { questionsById[it] }
            }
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
                "selectedAnswer" to (entry["selectedAnswer"] as? String ?: ""),
                "correctAnswer" to (question?.correctAnswer?.takeUnless { withdrawn } ?: emptyMap<String, Any>()),
                "rationale" to (question?.rationale?.takeUnless { withdrawn } ?: ""),
                "topic" to (question?.topic ?: ""),
                "ncjmmStep" to (question?.ncjmmStep ?: ""),
                "notice" to notice
            )
        }
    }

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
