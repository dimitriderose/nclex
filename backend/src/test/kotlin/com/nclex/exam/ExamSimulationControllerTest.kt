package com.nclex.exam

import com.nclex.exception.ExternalServiceException
import com.nclex.model.ExamSession
import com.nclex.model.ExamStatus
import io.mockk.*
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Nested
import org.junit.jupiter.api.Test
import java.time.Instant
import java.util.UUID

class ExamSimulationControllerTest {

    private val examSimulationService: ExamSimulationService = mockk()
    private lateinit var controller: ExamSimulationController
    private val userId = UUID.randomUUID()

    @BeforeEach
    fun setUp() {
        controller = ExamSimulationController(examSimulationService)
    }

    // ── startExam ──────────────────────────────────────────────────

    @Nested
    inner class StartExam {

        @Test
        fun `returns session data with next question`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                currentDifficulty = 0.5,
                timeLimitMinutes = 300
            )
            val nextQuestion = mapOf<String, Any>("questionId" to "q1", "topic" to "test")

            every { examSimulationService.startExam(userId) } returns session
            every { examSimulationService.getNextQuestion(session) } returns nextQuestion
            every { examSimulationService.elapsedSeconds(session) } returns 90L
            every { examSimulationService.endOtherExams(userId, session.id) } just Runs

            val result = controller.startExam(userId)

            assertThat(result.statusCode.value()).isEqualTo(200)
            @Suppress("UNCHECKED_CAST")
            val body = result.body as Map<String, Any>
            assertThat(body["sessionId"]).isEqualTo(session.id)
            assertThat(body["status"]).isEqualTo("IN_PROGRESS")
            assertThat(body["timeLimitMinutes"]).isEqualTo(300)
            assertThat(body["currentQuestion"]).isEqualTo(nextQuestion)
            assertThat(body["totalQuestions"]).isEqualTo(0)
            assertThat(body["currentDifficulty"]).isEqualTo(0.5)
            assertThat(body["elapsedSeconds"]).isEqualTo(90L)
            assertThat(body).containsKey("questionCount")
            assertThat(body["questionCount"]).isNull()
            verifyOrder {
                examSimulationService.getNextQuestion(session)
                examSimulationService.endOtherExams(userId, session.id)
                examSimulationService.elapsedSeconds(session)
            }
        }
    }

    // ── submitAnswer ───────────────────────────────────────────────

    @Nested
    inner class SubmitAnswer {

        @Test
        fun `returns answer result with next question merged in when exam continues`() {
            // Two-step orchestration (Architect "Transaction boundaries" finding — see
            // ExamSimulationService.submitAnswer's doc): the controller calls submitAnswer
            // (grades + persists, no `nextQuestion` in its "continues" response) and then
            // separately calls getNextQuestionForSession *after* that transaction has
            // committed — specifically so a cold-bank Claude call never runs while a
            // grading transaction holds a DB connection. Was: a single submitAnswer stub
            // returning `nextQuestion` directly, which the controller no longer relies on.
            val sessionId = UUID.randomUUID()
            val answerResult = mapOf<String, Any>("correct" to true, "examContinues" to true, "elapsedSeconds" to 10L)
            val nextQuestion = mapOf<String, Any>("questionId" to "q2", "stem" to "Next stem")
            val request = AnswerRequest("q1", listOf("A"), 30)

            every { examSimulationService.submitAnswer(userId, sessionId, request) } returns answerResult
            every { examSimulationService.getNextQuestionForSession(userId, sessionId) } returns nextQuestion
            every { examSimulationService.elapsedSeconds(userId, sessionId) } returns 120L

            val result = controller.submitAnswer(userId, sessionId, request)

            assertThat(result.statusCode.value()).isEqualTo(200)
            @Suppress("UNCHECKED_CAST")
            val body = result.body as Map<String, Any>
            assertThat(body["correct"]).isEqualTo(true)
            assertThat(body["examContinues"]).isEqualTo(true)
            assertThat(body["nextQuestion"]).isEqualTo(nextQuestion)
            assertThat(body["elapsedSeconds"]).isEqualTo(120L)
            verifyOrder {
                examSimulationService.getNextQuestionForSession(userId, sessionId)
                examSimulationService.elapsedSeconds(userId, sessionId)
            }
        }

        @Test
        fun `does not fetch next question when exam has ended`() {
            // examContinues = false (e.g. timeout/CAT termination/finish) — the controller
            // must not call getNextQuestionForSession at all (no question to serve, and no
            // reason to risk a cold-bank Claude call on a session that's already over).
            val sessionId = UUID.randomUUID()
            val finishResult = mapOf<String, Any>(
                "status" to "COMPLETED",
                "examContinues" to false
            )
            val request = AnswerRequest("q1", listOf("A"), 30)

            every { examSimulationService.submitAnswer(userId, sessionId, request) } returns finishResult

            val result = controller.submitAnswer(userId, sessionId, request)

            assertThat(result.statusCode.value()).isEqualTo(200)
            @Suppress("UNCHECKED_CAST")
            val body = result.body as Map<String, Any>
            assertThat(body["examContinues"]).isEqualTo(false)
            assertThat(body).doesNotContainKey("nextQuestion")
            verify(exactly = 0) { examSimulationService.getNextQuestionForSession(any(), any()) }
        }
    }

    // ── no question to serve ───────────────────────────────────────

    @Nested
    inner class QuestionUnavailable {

        private val failure = ExternalServiceException("unavailable")

        @Test
        fun `a saved answer still succeeds, with a null next question`() {
            val sessionId = UUID.randomUUID()
            val request = AnswerRequest("q1", listOf("A"), 30)
            every { examSimulationService.submitAnswer(userId, sessionId, request) } returns
                mapOf("correct" to true, "examContinues" to true)
            every { examSimulationService.getNextQuestionForSession(userId, sessionId) } throws failure
            every { examSimulationService.elapsedSeconds(userId, sessionId) } returns 5L

            val result = controller.submitAnswer(userId, sessionId, request)

            assertThat(result.statusCode.value()).isEqualTo(200)
            @Suppress("UNCHECKED_CAST")
            val body = result.body as Map<String, Any?>
            assertThat(body).containsEntry("correct", true)
                .containsEntry("examContinues", true)
                .containsEntry("nextQuestion", null)
        }

        @Test
        fun `other failures are not swallowed`() {
            val sessionId = UUID.randomUUID()
            val request = AnswerRequest("q1", listOf("A"), 30)
            every { examSimulationService.submitAnswer(userId, sessionId, request) } returns
                mapOf("examContinues" to true)
            every { examSimulationService.getNextQuestionForSession(userId, sessionId) } throws
                IllegalStateException("broken")

            assertThatThrownBy { controller.submitAnswer(userId, sessionId, request) }
                .isInstanceOf(IllegalStateException::class.java)
        }

        @Test
        fun `a start with no first question discards the exam and fails`() {
            val session = ExamSession(userId = userId)
            every { examSimulationService.startExam(userId) } returns session
            every { examSimulationService.getNextQuestion(session) } throws failure
            every { examSimulationService.discardExam(userId, session.id) } returns true

            assertThatThrownBy { controller.startExam(userId) }.isSameAs(failure)

            verify { examSimulationService.discardExam(userId, session.id) }
            verify(exactly = 0) { examSimulationService.endOtherExams(any(), any()) }
        }

        @Test
        fun `a failed start still ends the old exams when another request got a question`() {
            val session = ExamSession(userId = userId)
            every { examSimulationService.startExam(userId) } returns session
            every { examSimulationService.getNextQuestion(session) } throws failure
            every { examSimulationService.discardExam(userId, session.id) } returns false
            every { examSimulationService.endOtherExams(userId, session.id) } just Runs

            assertThatThrownBy { controller.startExam(userId) }.isSameAs(failure)

            verify { examSimulationService.endOtherExams(userId, session.id) }
        }
    }

    // ── finishExam ─────────────────────────────────────────────────

    @Nested
    inner class FinishExam {

        @Test
        fun `returns exam results`() {
            val sessionId = UUID.randomUUID()
            val results = mapOf<String, Any>("status" to "COMPLETED", "examContinues" to false)

            every { examSimulationService.finishExam(userId, sessionId) } returns results

            val result = controller.finishExam(userId, sessionId)

            assertThat(result.statusCode.value()).isEqualTo(200)
            @Suppress("UNCHECKED_CAST")
            val body = result.body as Map<String, Any>
            assertThat(body["examContinues"]).isEqualTo(false)
        }

        @Test
        fun `surfaces questionReview from service results untouched`() {
            // The controller is a thin pass-through over examSimulationService.finishExam's
            // results map (which buildExamResults populates with a `questionReview` key —
            // see ExamSimulationService.buildExamResults / buildQuestionReview). Confirm the
            // controller doesn't drop or transform it on the way to the HTTP response.
            val sessionId = UUID.randomUUID()
            val questionReview = listOf(
                mapOf<String, Any>(
                    "questionId" to UUID.randomUUID().toString(),
                    "correct" to true,
                    "stem" to "A client is prescribed...",
                    "options" to listOf(mapOf("id" to "a", "text" to "Option text")),
                    "selectedAnswer" to "a",
                    "correctAnswer" to mapOf("correctOptionIds" to listOf("a")),
                    "rationale" to "Because...",
                    "topic" to "Pharmacological and Parenteral Therapies",
                    "ncjmmStep" to "take_action"
                )
            )
            val results = mapOf<String, Any>(
                "status" to "COMPLETED",
                "examContinues" to false,
                "questionReview" to questionReview
            )

            every { examSimulationService.finishExam(userId, sessionId) } returns results

            val result = controller.finishExam(userId, sessionId)

            @Suppress("UNCHECKED_CAST")
            val body = result.body as Map<String, Any>
            assertThat(body["questionReview"]).isEqualTo(questionReview)
        }
    }

    // ── getExamState ───────────────────────────────────────────────

    @Nested
    inner class GetExamState {

        @Test
        fun `returns current state`() {
            val sessionId = UUID.randomUUID()
            val state = mapOf<String, Any>("status" to "IN_PROGRESS", "totalQuestions" to 50)

            every { examSimulationService.getExamState(userId, sessionId) } returns state

            val result = controller.getExamState(userId, sessionId)

            assertThat(result.statusCode.value()).isEqualTo(200)
        }

        @Test
        fun `surfaces questionReview when exam has ended`() {
            // For a non-IN_PROGRESS session, getExamState merges in buildExamResults' map
            // (which includes `questionReview`) — confirm the controller passes it through
            // verbatim rather than stripping/reshaping it.
            val sessionId = UUID.randomUUID()
            val questionReview = listOf(
                mapOf<String, Any>("questionId" to "", "correct" to false, "stem" to "")
            )
            val state = mapOf<String, Any>(
                "status" to "COMPLETED",
                "totalQuestions" to 80,
                "questionReview" to questionReview
            )

            every { examSimulationService.getExamState(userId, sessionId) } returns state

            val result = controller.getExamState(userId, sessionId)

            @Suppress("UNCHECKED_CAST")
            val body = result.body as Map<String, Any>
            assertThat(body["questionReview"]).isEqualTo(questionReview)
        }
    }

    // ── getCurrentExam ─────────────────────────────────────────────

    @Nested
    inner class GetCurrentExam {

        @Test
        fun `passes the current exam through`() {
            val current = mapOf<String, Any?>("exam" to null)
            every { examSimulationService.getCurrentExam(userId) } returns current

            val result = controller.getCurrentExam(userId)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body).isEqualTo(current)
        }
    }

    // ── getExamHistory ─────────────────────────────────────────────

    @Nested
    inner class GetExamHistory {

        @Test
        fun `returns history list`() {
            val sessions = listOf(
                mapOf<String, Any>("sessionId" to UUID.randomUUID(), "status" to "COMPLETED")
            )
            every { examSimulationService.getExamHistory(userId) } returns sessions

            val result = controller.getExamHistory(userId)

            assertThat(result.statusCode.value()).isEqualTo(200)
        }
    }

    // ── AnswerRequest DTO ──────────────────────────────────────────

    @Nested
    inner class DTOs {

        @Test
        fun `AnswerRequest defaults`() {
            val req = AnswerRequest("q1", listOf("A"))
            assertThat(req.timeSpentSeconds).isEqualTo(0)
        }

        @Test
        fun `AnswerRequest with time`() {
            val req = AnswerRequest("q1", listOf("B"), 45)
            assertThat(req.timeSpentSeconds).isEqualTo(45)
        }
    }
}
