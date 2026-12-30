package com.nclex.exam

import jakarta.validation.Valid
import jakarta.validation.constraints.Max
import jakarta.validation.constraints.Min
import jakarta.validation.constraints.NotBlank
import jakarta.validation.constraints.NotEmpty
import jakarta.validation.constraints.Size
import com.nclex.exception.ExternalServiceException
import org.slf4j.LoggerFactory
import org.springframework.http.ResponseEntity
import org.springframework.security.core.annotation.AuthenticationPrincipal
import org.springframework.web.bind.annotation.*
import java.util.UUID

@RestController
@RequestMapping("/api/exam")
class ExamSimulationController(
    private val examSimulationService: ExamSimulationService
) {
    private val logger = LoggerFactory.getLogger(javaClass)

    /**
     * POST /api/exam/start
     * Start a new timed exam simulation. With no body, or no questionCount, it is adaptive.
     */
    @PostMapping("/start")
    fun startExam(
        @AuthenticationPrincipal userId: UUID,
        @Valid @RequestBody(required = false) request: StartExamRequest? = null
    ): ResponseEntity<Any> {
        val session = examSimulationService.startExam(userId, request?.questionCount)
        val question = try {
            examSimulationService.getNextQuestion(session)
        } catch (e: Exception) {
            // Its clock would otherwise run on an exam with no question.
            if (!examSimulationService.discardExam(userId, session.id)) {
                examSimulationService.endOtherExams(userId, session.id)
            }
            throw e
        }
        examSimulationService.endOtherExams(userId, session.id)
        return ResponseEntity.ok(mapOf(
            "sessionId" to session.id,
            "status" to session.status.name,
            "timeLimitMinutes" to session.timeLimitMinutes,
            "currentQuestion" to question,
            // Read after the question is ready: the clock ran while it was generated.
            "elapsedSeconds" to examSimulationService.elapsedSeconds(session),
            "totalQuestions" to session.totalQuestions,
            "currentDifficulty" to session.currentDifficulty,
            "questionCount" to session.questionCount
        ))
    }

    /**
     * POST /api/exam/{id}/answer
     * Submit an answer to the current question.
     *
     * The next question is fetched after grading has committed; nextQuestion is null if it
     * couldn't be loaded.
     */
    @PostMapping("/{id}/answer")
    fun submitAnswer(
        @AuthenticationPrincipal userId: UUID,
        @PathVariable id: UUID,
        @Valid @RequestBody request: AnswerRequest
    ): ResponseEntity<Any> {
        val result = examSimulationService.submitAnswer(userId, id, request)
        val examContinues = result["examContinues"] as? Boolean ?: false
        val response = if (examContinues) {
            val question = try {
                examSimulationService.getNextQuestionForSession(userId, id)
            } catch (e: ExternalServiceException) {
                // The answer is saved, so this must not look like a failed submission.
                logger.warn("No next question for exam {}: {}", id, e.message)
                null
            }
            // Replaces the value from grading, which predates the wait for the question.
            result + mapOf(
                "nextQuestion" to question,
                "elapsedSeconds" to examSimulationService.elapsedSeconds(userId, id)
            )
        } else {
            result
        }
        return ResponseEntity.ok(response)
    }

    /**
     * POST /api/exam/{id}/finish
     * Finish the exam (early stop or normal completion).
     */
    @PostMapping("/{id}/finish")
    fun finishExam(
        @AuthenticationPrincipal userId: UUID,
        @PathVariable id: UUID
    ): ResponseEntity<Any> {
        val results = examSimulationService.finishExam(userId, id)
        return ResponseEntity.ok(results)
    }

    /**
     * GET /api/exam/current
     * The exam that can be resumed, if any.
     */
    @GetMapping("/current")
    fun getCurrentExam(
        @AuthenticationPrincipal userId: UUID
    ): ResponseEntity<Any> = ResponseEntity.ok(examSimulationService.getCurrentExam(userId))

    /**
     * GET /api/exam/{id}
     * Get current exam state.
     */
    @GetMapping("/{id}")
    fun getExamState(
        @AuthenticationPrincipal userId: UUID,
        @PathVariable id: UUID
    ): ResponseEntity<Any> {
        val state = examSimulationService.getExamState(userId, id)
        return ResponseEntity.ok(state)
    }

    /**
     * GET /api/exam/history
     * Get all past exam sessions.
     */
    @GetMapping("/history")
    fun getExamHistory(
        @AuthenticationPrincipal userId: UUID
    ): ResponseEntity<Any> {
        val sessions = examSimulationService.getExamHistory(userId)
        return ResponseEntity.ok(sessions)
    }
}

private const val QUESTION_COUNT_RANGE =
    "must be between ${ExamSimulationService.MIN_QUESTIONS} and ${ExamSimulationService.MAX_QUESTIONS}"

data class StartExamRequest(
    @field:Min(ExamSimulationService.MIN_QUESTIONS.toLong(), message = QUESTION_COUNT_RANGE)
    @field:Max(ExamSimulationService.MAX_QUESTIONS.toLong(), message = QUESTION_COUNT_RANGE)
    val questionCount: Int? = null
)

data class AnswerRequest(
    @field:NotBlank(message = "questionId is required")
    val questionId: String,
    /** Option ids, or for a dosage question the one typed number. */
    @field:NotEmpty(message = "selectedAnswers is required")
    @field:Size(max = 26, message = "selectedAnswers must have at most 26 entries")
    val selectedAnswers: List<
        @NotBlank(message = "an answer must not be blank")
        @Size(max = 100, message = "an answer must be at most 100 characters")
        String>,
    @field:Min(0, message = "timeSpentSeconds must be >= 0")
    val timeSpentSeconds: Int = 0
)
