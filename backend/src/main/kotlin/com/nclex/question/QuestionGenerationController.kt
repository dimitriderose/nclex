package com.nclex.question

import com.fasterxml.jackson.annotation.JsonIgnore
import com.nclex.config.extractUserId
import com.nclex.exception.ExternalServiceException
import com.nclex.exception.NotFoundException
import com.nclex.model.QuestionAttempt
import com.nclex.stats.fullOrNothing
import com.nclex.stats.isValidCredit
import com.nclex.repository.GeneratedQuestionRepository
import com.nclex.repository.QuestionAttemptRepository
import com.nclex.repository.UserStatsRepository
import jakarta.servlet.http.HttpServletRequest
import jakarta.validation.Valid
import jakarta.validation.constraints.AssertTrue
import jakarta.validation.constraints.NotBlank
import jakarta.validation.constraints.Max
import jakarta.validation.constraints.Min
import jakarta.validation.constraints.NotEmpty
import jakarta.validation.constraints.Pattern
import jakarta.validation.constraints.Size
import org.springframework.http.ResponseEntity
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.bind.annotation.*
import java.time.Duration
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID

@RestController
@RequestMapping("/api/questions")
class QuestionGenerationController(
    private val questionBankService: QuestionBankService,
    private val generatedQuestionRepository: GeneratedQuestionRepository,
    private val questionAttemptRepository: QuestionAttemptRepository,
    private val wrongAnswerFlagger: WrongAnswerFlagger,
    private val userStatsRepository: UserStatsRepository
) {
    /**
     * Bank-first single-question fetch (Phase 1): delegates to [QuestionBankService], which
     * generates and saves a question when the bank has none. Only saved questions are returned,
     * since an attempt on an unsaved id would be lost. If that gives nothing, an excluded bank
     * question other than the last is served again; with none, the request fails.
     */
    @PostMapping("/generate")
    fun generateQuestion(
        @Valid @RequestBody body: GenerateRequest,
        request: HttpServletRequest
    ): ResponseEntity<GeneratedQuestionResponse> {
        val userId = extractUserId(request)
        val difficulty = body.difficulty ?: "medium"
        val excludeIds = body.excludeIds.orEmpty().filterNotNull()
        val focus = QuestionFocus(body.ncjmmStep, body.subtopic)
        val question = questionBankService.getQuestions(
            topic = body.topic,
            questionType = body.questionType,
            difficulty = difficulty,
            userId = userId,
            count = 1,
            excludeIds = excludeIds,
            focus = focus
        ).firstOrNull()
            ?: excludeIds.lastOrNull()?.let {
                questionBankService.findRepeatQuestion(body.topic, body.questionType, difficulty, userId, it, focus)
            }
            ?: throw ExternalServiceException("Could not generate a question. Please try again.")
        return ResponseEntity.ok(question)
    }

    /**
     * Bank-first batch fetch (Phase 1): same orchestration as [generateQuestion], one
     * [QuestionBankService.getQuestions] call per (topic, questionType) pairing so each
     * pairing gets its own bank-first lookup + shortfall generation, mirroring how
     * [QuestionGenerationService.generateBatch] cycled topics/types per index.
     *
     * With `savedOnly`, only bank questions are returned, possibly none. A pairing's shortfall is
     * not made up from the others, so that a mixed request doesn't turn into a single type.
     */
    @PostMapping("/generate/batch")
    fun generateBatch(
        @Valid @RequestBody body: BatchGenerateRequest,
        request: HttpServletRequest
    ): ResponseEntity<List<GeneratedQuestionResponse>> {
        val userId = extractUserId(request)
        val difficulty = body.difficulty ?: "medium"
        val effectiveCount = body.count.coerceAtMost(20)
        // One deadline for the whole request, not one per group.
        val deadline = Instant.now().plus(QuestionBankService.REQUEST_TIME_BUDGET)

        val excludeIds = body.excludeIds.orEmpty().filterNotNull()
        val focus = QuestionFocus(body.ncjmmStep, body.subtopic)
        // Refuses an unknown sub-topic before any topic has had questions written for it.
        body.subtopic?.let { name -> body.topics.distinct().forEach { questionBankService.knownSubtopic(it, name) } }
        val questions = mutableListOf<GeneratedQuestionResponse>()
        var i = 0
        while (i < effectiveCount) {
            val topic = body.topics[i % body.topics.size]
            val qType = body.questionTypes[i % body.questionTypes.size]
            // Group consecutive indices that share the same (topic, type) into one bank
            // request so the ~70% cap and bank lookup operate on a meaningful batch size
            // rather than degenerating into N single-question calls.
            var groupSize = 1
            while (i + groupSize < effectiveCount &&
                body.topics[(i + groupSize) % body.topics.size] == topic &&
                body.questionTypes[(i + groupSize) % body.questionTypes.size] == qType
            ) {
                groupSize++
            }
            questions.addAll(
                questionBankService.getQuestions(
                    topic = topic,
                    questionType = qType,
                    difficulty = difficulty,
                    userId = userId,
                    count = groupSize,
                    deadline = deadline,
                    excludeIds = excludeIds + questions.map { UUID.fromString(it.id) },
                    focus = focus,
                    background = body.background,
                    savedOnly = body.savedOnly
                )
            )
            i += groupSize
        }

        return ResponseEntity.ok(questions)
    }

    /** The sub-topics a student can choose under [topic]; empty for anything but a practice category. */
    @GetMapping("/subtopics")
    fun subtopics(
        @RequestParam(defaultValue = "") topic: String,
        request: HttpServletRequest
    ): ResponseEntity<List<String>> {
        extractUserId(request)
        return ResponseEntity.ok(questionBankService.subtopicChoices(topic))
    }

    /**
     * POST /api/questions/{id}/attempt — records a per-user attempt against a bank question
     * (Phase 4: "record every attempt in question_attempts"). `id` must reference an existing
     * `generated_questions` row (FK constraint) — 404 if it doesn't, so a stale
     * id can't silently create an orphaned attempt row.
     *
     * A wrong answer also goes into the review queue; the client relies on this.
     *
     * Answers given offline arrive later with their `attemptedAt`, possibly more than once when a
     * response was lost: a repeat returns the stored attempt (200) instead of saving another.
     */
    @PostMapping("/{id}/attempt")
    @Transactional
    fun recordAttempt(
        @PathVariable id: UUID,
        @Valid @RequestBody body: RecordAttemptRequest,
        request: HttpServletRequest
    ): ResponseEntity<Map<String, Any>> {
        val userId = extractUserId(request)
        val question = generatedQuestionRepository.findById(id)
            .orElseThrow { NotFoundException("Question not found: $id") }
        // Makes simultaneous copies of one attempt take turns until commit, so the second sees the first.
        // Every registered user has a stats row; without one there is only no lock.
        if (body.attemptedAt != null) userStatsRepository.findByUserIdForUpdate(userId)
        val now = Instant.now()
        // Truncated to what Postgres keeps, so a repeat matches the stored value.
        val sentAt = body.attemptedAt?.takeUnless { it.isAfter(now.plus(MAX_CLOCK_SKEW)) }?.truncatedTo(ChronoUnit.MICROS)
        val existing = sentAt?.let {
            questionAttemptRepository.findFirstByUserIdAndQuestionIdAndAttemptedAt(userId, id, it)
        }
        val attempt = existing ?: questionAttemptRepository.save(
            QuestionAttempt(
                userId = userId,
                questionId = id,
                correct = body.correct,
                credit = body.credit ?: fullOrNothing(body.correct),
                source = body.source ?: "practice",
                attemptedAt = sentAt ?: now
            )
        )

        if (!body.correct) {
            wrongAnswerFlagger.flag(userId, question)
        }

        return ResponseEntity.status(if (existing == null) 201 else 200).body(
            mapOf(
                "id" to attempt.id,
                "questionId" to attempt.questionId,
                "correct" to attempt.correct,
                "credit" to attempt.credit,
                "source" to attempt.source,
                "attemptedAt" to attempt.attemptedAt.toString()
            )
        )
    }
}

// A device clock may run a little ahead. Its time is kept as sent, so that a repeat still matches.
private val MAX_CLOCK_SKEW: Duration = Duration.ofMinutes(5)

// Also used by the NGN case request.
internal const val DIFFICULTY_PATTERN = "easy|medium|hard"
internal const val DIFFICULTY_MESSAGE = "difficulty must be easy, medium or hard"

// The size of the topic column.
internal const val TOPIC_MAX_LENGTH = 255
internal const val TOPIC_LENGTH_MESSAGE = "topic must be at most $TOPIC_MAX_LENGTH characters"

private const val MAX_EXCLUDE_IDS = 500
private const val EXCLUDE_IDS_MESSAGE = "excludeIds must have at most $MAX_EXCLUDE_IDS entries"

private const val QUESTION_TYPE_MESSAGE = "questionType must be one of mc, sata, dosage, pharmacology"

private const val NCJMM_STEP_MESSAGE =
    "ncjmmStep must be one of recognize_cues, analyze_cues, prioritize_hypotheses, generate_solutions, " +
        "take_action, evaluate_outcomes"

private const val SUBTOPIC_MAX_LENGTH = 100
private const val SUBTOPIC_LENGTH_MESSAGE = "subtopic must be at most $SUBTOPIC_MAX_LENGTH characters"
private const val SUBTOPIC_ANY_TOPIC_MESSAGE = "choose a topic to practise a sub-topic"

private fun isStepKnown(step: String?) = step == null || step in QuestionGenerationService.NCJMM_STEPS

data class GenerateRequest(
    @field:NotBlank
    @field:Size(max = TOPIC_MAX_LENGTH, message = TOPIC_LENGTH_MESSAGE)
    val topic: String,
    val questionType: String = "mc",
    @field:Pattern(regexp = DIFFICULTY_PATTERN, message = DIFFICULTY_MESSAGE)
    val difficulty: String? = "medium",
    val ncjmmStep: String? = null,
    // Unused, but kept so existing clients' requests still parse.
    val context: Map<String, Any>? = null,
    // Questions already shown, oldest first. They are not served again unless nothing else is
    // left, and the last one, just shown, never is. A JSON null can reach the list or its elements.
    @field:Size(max = MAX_EXCLUDE_IDS, message = EXCLUDE_IDS_MESSAGE)
    val excludeIds: List<UUID?>? = emptyList(),
    @field:Size(max = SUBTOPIC_MAX_LENGTH, message = SUBTOPIC_LENGTH_MESSAGE)
    val subtopic: String? = null
) {
    @get:AssertTrue(message = QUESTION_TYPE_MESSAGE)
    val isQuestionTypeKnown: Boolean
        get() = questionType in QuestionGenerationService.QUESTION_TYPES

    @get:AssertTrue(message = NCJMM_STEP_MESSAGE)
    val isNcjmmStepKnown: Boolean
        get() = isStepKnown(ncjmmStep)

    @get:AssertTrue(message = SUBTOPIC_ANY_TOPIC_MESSAGE)
    val isSubtopicWithinATopic: Boolean
        get() = subtopic == null || topic != QuestionBankService.ANY_TOPIC
}

data class BatchGenerateRequest(
    @field:Size(min = 1, message = "At least one topic is required")
    val topics: List<String>,
    @field:Min(1, message = "count must be >= 1")
    @field:Max(20, message = "count must be <= 20")
    val count: Int = 5,
    @field:NotEmpty(message = "At least one questionType is required")
    val questionTypes: List<String> = listOf("mc"),
    @field:Pattern(regexp = DIFFICULTY_PATTERN, message = DIFFICULTY_MESSAGE)
    val difficulty: String? = "medium",
    @field:Size(max = MAX_EXCLUDE_IDS, message = EXCLUDE_IDS_MESSAGE)
    val excludeIds: List<UUID?>? = emptyList(),
    val ncjmmStep: String? = null,
    @field:Size(max = SUBTOPIC_MAX_LENGTH, message = SUBTOPIC_LENGTH_MESSAGE)
    val subtopic: String? = null,
    // Fetched ahead without the student asking, e.g. to fill the offline bank.
    val background: Boolean = false,
    // Only questions already in the bank: quick, and no Claude calls.
    val savedOnly: Boolean = false
) {
    @get:AssertTrue(message = NCJMM_STEP_MESSAGE)
    val isNcjmmStepKnown: Boolean
        get() = isStepKnown(ncjmmStep)

    @get:AssertTrue(message = SUBTOPIC_ANY_TOPIC_MESSAGE)
    val isSubtopicWithinATopic: Boolean
        get() = subtopic == null || QuestionBankService.ANY_TOPIC !in topics

    // Checked here because Kotlin drops annotations on list elements by default.
    // A JSON null can reach these lists despite their type.
    @get:AssertTrue(message = "each topic must be non-blank and at most $TOPIC_MAX_LENGTH characters")
    val isEveryTopicValid: Boolean
        get() = topics.all { !it.isNullOrBlank() && it.length <= TOPIC_MAX_LENGTH }

    @get:AssertTrue(message = QUESTION_TYPE_MESSAGE)
    val isEveryQuestionTypeKnown: Boolean
        get() = questionTypes.all { it in QuestionGenerationService.QUESTION_TYPES }
}

data class RecordAttemptRequest(
    val correct: Boolean,
    // Discriminator so practice/exam history stay queryable from one table (plan's
    // "Coordination with issue #22") — defaults to "practice" since this endpoint's
    // primary caller is Practice mode; exam attempts are written server-side by
    // ExamSimulationService with source = "exam".
    val source: String? = "practice",
    // When the question was answered, if sent later. Missing or well in the future means now.
    val attemptedAt: Instant? = null,
    // The share of a select-all answer earned, 0 to 1. Missing (an older page or a queued answer)
    // means all of it or none, by `correct`.
    val credit: Double? = null
) {
    @get:AssertTrue(message = "credit must be from 0 to 1, and 1 exactly when correct")
    val isCreditConsistent: Boolean
        get() = credit == null || isValidCredit(credit, correct)
}

data class GeneratedQuestionResponse(
    val id: String,
    val type: String,
    val stem: String,
    val options: List<QuestionOptionDTO>,
    val rationale: String,
    val ncjmmStep: String,
    val ncjmmValidated: Boolean,
    val topic: String,
    val subtopic: String?,
    val difficulty: String,
    val source: String,
    val sourceKey: String,
    val partialCredit: Boolean?,
    val calculation: CalculationDTO?,
    val createdAt: String,
    /** The drug chosen for this question, kept for the bank and never sent to the client. */
    @get:JsonIgnore
    val drug: String? = null
)

data class QuestionOptionDTO(
    val id: String,
    val text: String,
    val isCorrect: Boolean
)

data class CalculationDTO(
    val formula: String,
    val correctAnswer: Double,
    val unit: String,
    val tolerance: Double?
)

data class ValidationResult(
    val isValid: Boolean,
    val suggestedStep: String?,
    val confidence: Double,
    val reasoning: String
)
