package com.nclex.admin

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.nclex.exception.GlobalExceptionHandler
import com.nclex.model.QuestionReport
import com.nclex.repository.QuestionReportRepository
import io.mockk.*
import org.assertj.core.api.Assertions.assertThat
import org.hamcrest.Matchers.containsString
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Nested
import org.junit.jupiter.api.Test
import org.springframework.http.MediaType
import org.springframework.test.web.servlet.ResultActions
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status
import org.springframework.test.web.servlet.setup.MockMvcBuilders
import java.security.Principal
import java.util.UUID

class QuestionReportControllerTest {

    private val questionReportRepository: QuestionReportRepository = mockk()
    private val principal: Principal = mockk()

    private lateinit var controller: QuestionReportController
    private val userId = UUID.randomUUID()

    @BeforeEach
    fun setUp() {
        controller = QuestionReportController(questionReportRepository)
        every { principal.name } returns userId.toString()
        every { questionReportRepository.findPendingDuplicate(any(), any(), any(), any()) } returns null
    }

    // ── submitReport ───────────────────────────────────────────────

    @Nested
    inner class SubmitReport {

        @Test
        fun `creates report with user ID and returns 200`() {
            every { questionReportRepository.save(any()) } answers { firstArg() }

            val body = SubmitReportRequest(
                questionTopic = "Pharmacology",
                questionData = mapOf("stem" to "Test question"),
                reportReason = "Clinically incorrect answer",
                userNotes = "The correct answer should be B"
            )

            val result = controller.submitReport(body, principal)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body!!.userId).isEqualTo(userId)
            assertThat(result.body!!.questionTopic).isEqualTo("Pharmacology")
            assertThat(result.body!!.reportReason).isEqualTo("Clinically incorrect answer")
            assertThat(result.body!!.userNotes).isEqualTo("The correct answer should be B")
        }

        @Test
        fun `null userNotes is accepted`() {
            every { questionReportRepository.save(any()) } answers { firstArg() }

            val body = SubmitReportRequest(
                questionTopic = "Cardiology",
                questionData = mapOf("stem" to "Test question"),
                reportReason = "Wrong rationale",
                userNotes = null
            )

            val result = controller.submitReport(body, principal)

            assertThat(result.body!!.userNotes).isNull()
        }

        @Test
        fun `returns the pending duplicate with 200 without saving`() {
            val existing = QuestionReport(userId = userId, questionTopic = "Pharm", reportReason = "Wrong rationale")
            every {
                questionReportRepository.findPendingDuplicate(
                    userId, "Wrong rationale", "Notes", """{"stem":"Q1","scenario":"S"}"""
                )
            } returns existing

            val result = controller.submitReport(
                SubmitReportRequest("Pharm", mapOf("stem" to "Q1", "scenario" to "S"), "Wrong rationale", " Notes "),
                principal
            )

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body).isSameAs(existing)
            verify(exactly = 0) { questionReportRepository.save(any()) }
        }

        @Test
        fun `notes are trimmed and blank notes become null for lookup and save`() {
            every { questionReportRepository.save(any()) } answers { firstArg() }

            listOf(" Notes\n" to "Notes", "   " to null, "" to null).forEach { (raw, expected) ->
                clearMocks(questionReportRepository, answers = false)

                val result = controller.submitReport(
                    SubmitReportRequest("Pharm", mapOf("stem" to "Q1"), "Wrong rationale", raw), principal
                )

                assertThat(result.body!!.userNotes).isEqualTo(expected)
                verify(exactly = 1) {
                    questionReportRepository.findPendingDuplicate(userId, "Wrong rationale", expected, any())
                }
            }
        }
    }

    // ── validation ─────────────────────────────────────────────────

    @Nested
    inner class Validation {

        private val valid = mapOf<String, Any?>(
            "questionTopic" to "Pharmacology",
            "questionData" to mapOf("stem" to "Test question"),
            "reportReason" to "Wrong rationale"
        )

        private fun post(body: Map<String, Any?>): ResultActions {
            every { questionReportRepository.save(any()) } answers { firstArg() }
            val mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(GlobalExceptionHandler(mockk(), mockk(), mockk()))
                .build()
            return mockMvc.perform(
                MockMvcRequestBuilders.post("/api/reports")
                    .principal(principal)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(jacksonObjectMapper().writeValueAsString(body))
            )
        }

        private fun assertRejected(body: Map<String, Any?>, message: String) {
            post(body)
                .andExpect(status().isBadRequest)
                .andExpect(jsonPath("$.error").value("ValidationException"))
                .andExpect(jsonPath("$.message", containsString(message)))
            verify(exactly = 0) { questionReportRepository.save(any()) }
        }

        @Test
        fun `every listed reason is accepted`() {
            listOf(
                "Clinically incorrect answer",
                "Wrong rationale",
                "Outdated information",
                "Confusing / poorly worded",
                "Other"
            ).forEach { reason ->
                post(valid + ("reportReason" to reason) + ("userNotes" to "Details"))
                    .andExpect(status().isOk)
            }
        }

        @Test
        fun `values at the length limits are accepted`() {
            post(valid + ("questionTopic" to "t".repeat(255)) + ("userNotes" to "n".repeat(500)))
                .andExpect(status().isOk)
        }

        @Test
        fun `blank, missing, null or oversized topic is rejected`() {
            assertRejected(valid + ("questionTopic" to "  "), "questionTopic is required")
            assertRejected(valid - "questionTopic", "questionTopic is required")
            assertRejected(valid + ("questionTopic" to null), "questionTopic is required")
            assertRejected(valid + ("questionTopic" to "t".repeat(256)), "at most 255")
        }

        @Test
        fun `unknown or missing reason is rejected`() {
            assertRejected(valid + ("reportReason" to "wrong rationale"), "not a recognised reason")
            assertRejected(valid + ("reportReason" to "Wrong rationale "), "not a recognised reason")
            assertRejected(valid - "reportReason", "reportReason is required")
        }

        @Test
        fun `oversized notes are rejected`() {
            assertRejected(valid + ("userNotes" to "n".repeat(501)), "at most 500")
        }

        @Test
        fun `Other requires non-blank notes`() {
            val other = valid + ("reportReason" to "Other")
            assertRejected(other, "userNotes is required")
            assertRejected(other + ("userNotes" to "  "), "userNotes is required")
        }

        @Test
        fun `questionData is limited to 100,000 characters of JSON`() {
            val overhead = jacksonObjectMapper().writeValueAsString(mapOf("stem" to "")).length
            fun data(length: Int) = mapOf("stem" to "s".repeat(length - overhead))

            post(valid + ("questionData" to data(100_000))).andExpect(status().isOk)
            clearMocks(questionReportRepository, answers = false)
            assertRejected(valid + ("questionData" to data(100_001)), "questionData must be at most 100000")
        }

        @Test
        fun `questionData needs a non-blank string stem`() {
            listOf(emptyMap(), mapOf("stem" to " "), mapOf("stem" to 7), mapOf("stem" to null), null).forEach {
                assertRejected(valid + ("questionData" to it), "questionData.stem is required")
            }
        }
    }

    // ── myReports ──────────────────────────────────────────────────

    @Nested
    inner class MyReports {

        @Test
        fun `returns user reports`() {
            val reports = listOf(
                QuestionReport(userId = userId, questionTopic = "Pharm", reportReason = "Wrong"),
                QuestionReport(userId = userId, questionTopic = "Cardio", reportReason = "Unclear")
            )
            every { questionReportRepository.findByUserId(userId) } returns reports

            val result = controller.myReports(principal)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body).hasSize(2)
        }

        @Test
        fun `empty reports returns empty list`() {
            every { questionReportRepository.findByUserId(userId) } returns emptyList()

            val result = controller.myReports(principal)

            assertThat(result.body).isEmpty()
        }
    }

    // ── DTOs ───────────────────────────────────────────────────────

    @Nested
    inner class DTOs {

        @Test
        fun `SubmitReportRequest defaults`() {
            val req = SubmitReportRequest("topic", emptyMap(), "reason")
            assertThat(req.userNotes).isNull()
        }
    }
}
