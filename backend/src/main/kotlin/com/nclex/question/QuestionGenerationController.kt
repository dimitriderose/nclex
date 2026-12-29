package com.nclex.question

import com.nclex.config.extractUserId
import com.nclex.exception.ExternalServiceException
import com.nclex.exception.NotFoundException
import com.nclex.model.FlagCategory
import com.nclex.model.FlaggedQuestion
import com.nclex.model.GeneratedQuestion
import com.nclex.model.QuestionAttempt
import com.nclex.repository.FlaggedQuestionRepository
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
    private val flaggedQuestionRepository: FlaggedQuestionRepository,
    private val userStatsRepository: UserStatsRepository
) {
    /**
     * Bank-first single-question fetch (Phase 1): delegates to [QuestionBankService], which
     * generates and saves a question when the bank has none. Only saved questions are returned,
     * since an attempt on an unsaved id would be lost; if there is none, the request fails.
     */
    @PostMapping("/generate")
    fun generateQuestion(
        @Valid @RequestBody body: GenerateRequest,
        request: HttpServletRequest
    ): ResponseEntity<GeneratedQuestionResponse> {
        val userId = extractUserId(request)
        val question = questionBankService.getQuestions(
            topic = body.topic,
            questionType = body.questionType,
            difficulty = body.difficulty ?: "medium",
            userId = userId,
            count = 1
        ).firstOrNull() ?: throw ExternalServiceException("Could not generate a question. Please try again.")
        return ResponseEntity.ok(question)
    }

    /**
     * Bank-first batch fetch (Phase 1): same orchestration as [generateQuestion], one
     * [QuestionBankService.getQuestions] call per (topic, questionType) pairing so each
     * pairing gets its own bank-first lookup + shortfall generation, mirroring how
     * [QuestionGenerationService.generateBatch] cycled topics/types per index.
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
                    deadline = deadline
                )
            )
            i += groupSize
        }

        return ResponseEntity.ok(questions)
    }

    /**
     * POST /api/questions/{id}/attempt — records a per-user attempt against a bank question
     * (Phase 4: "record every attempt in question_attempts"). `id` must reference an existing
     * `generated_questions` row (FK constraint) — 404 if it doesn't, so a stale/placeholder
     * id can't silently create an orphaned attempt row.
     *
     * Also implements Phase 4's "when the answer is incorrect, auto-create a
     * `flagged_questions` entry with `category = WRONG` linked via `question_id`" — the
     * frontend (question-service.ts: recordAttempt doc) deliberately does NOT duplicate this
     * logic client-side ("the client doesn't need to duplicate that logic"), so it must live
     * here for the contract to actually be fulfilled end to end.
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
                source = body.source ?: "practice",
                attemptedAt = sentAt ?: now
            )
        )

        if (!body.correct) {
            autoFlagWrongAnswer(userId, question)
        }

        return ResponseEntity.status(if (existing == null) 201 else 200).body(
            mapOf(
                "id" to attempt.id,
                "questionId" to attempt.questionId,
                "correct" to attempt.correct,
                "source" to attempt.source,
                "attemptedAt" to attempt.attemptedAt.toString()
            )
        )
    }

    /**
     * Auto-creates a WRONG-category flag linked via question_id when the user misses a
     * bank question — feeds "questions that gave you trouble" directly into the existing,
     * tested ReviewQueue/SM-2 flow (plan's Phase 4) rather than building a parallel feature.
     * Idempotent per (user, question): skips creation if a WRONG flag for this question
     * already exists, so repeatedly missing the same question doesn't spam duplicate rows
     * (SM-2's repetitionCount/easinessFactor already capture "keeps getting this wrong").
     */
    private fun autoFlagWrongAnswer(userId: UUID, question: GeneratedQuestion) {
        if (flaggedQuestionRepository.existsByUserIdAndQuestionIdAndCategory(userId, question.id, FlagCategory.WRONG)) {
            return
        }
        flaggedQuestionRepository.save(
            FlaggedQuestion(
                userId = userId,
                topic = question.topic,
                question = buildMap {
                    put("stem", question.stem)
                    put("options", question.options)
                    put("rationale", question.rationale)
                    put("type", question.questionType)
                    put("difficulty", question.difficulty)
                    // Dosage questions can't be shown or scored in review without it.
                    question.correctAnswer["calculation"]?.let { put("calculation", it) }
                },
                category = FlagCategory.WRONG,
                questionId = question.id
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

private const val QUESTION_TYPE_MESSAGE = "questionType must be one of mc, sata, dosage, pharmacology"

data class GenerateRequest(
    @field:NotBlank
    @field:Size(max = TOPIC_MAX_LENGTH, message = TOPIC_LENGTH_MESSAGE)
    val topic: String,
    val questionType: String = "mc",
    @field:Pattern(regexp = DIFFICULTY_PATTERN, message = DIFFICULTY_MESSAGE)
    val difficulty: String? = "medium",
    // Unused, but kept so existing clients' requests still parse.
    val ncjmmStep: String? = null,
    val context: Map<String, Any>? = null
) {
    @get:AssertTrue(message = QUESTION_TYPE_MESSAGE)
    val isQuestionTypeKnown: Boolean
        get() = questionType in QuestionGenerationService.QUESTION_TYPES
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
    val difficulty: String? = "medium"
) {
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
    val attemptedAt: Instant? = null
)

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
    val createdAt: String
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
