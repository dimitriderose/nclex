package com.nclex.exception

import com.nclex.audit.AuditLogger
import com.nclex.config.RateLimitService
import com.nclex.model.AuditLog
import io.mockk.*
import jakarta.servlet.http.HttpServletRequest
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Nested
import org.junit.jupiter.api.Test
import java.util.UUID

class ClientErrorControllerTest {

    private val auditLogger: AuditLogger = mockk()
    private val rateLimitService: RateLimitService = mockk()
    private val httpRequest: HttpServletRequest = mockk()

    private lateinit var controller: ClientErrorController

    @BeforeEach
    fun setUp() {
        controller = ClientErrorController(auditLogger, rateLimitService)
        every { rateLimitService.tryConsumeClientError(any()) } returns true
        every { auditLogger.log(any(), any(), any(), any(), any()) } returns AuditLog(eventType = "test")
        every { httpRequest.getHeader("X-Real-IP") } returns null
    }

    // ── reportClientError ──────────────────────────────────────────

    @Nested
    inner class ReportClientError {

        @Test
        fun `logs error with all fields and returns 200`() {
            val userId = UUID.randomUUID()
            every { httpRequest.getAttribute("userId") } returns userId
            every { httpRequest.remoteAddr } returns "10.0.0.1"
            every { httpRequest.getHeader("User-Agent") } returns "Mozilla/5.0"

            val report = ClientErrorReport(
                message = "TypeError: Cannot read property",
                componentStack = "at Component.render",
                url = "/dashboard"
            )

            val result = controller.reportClientError(report, httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body!!["status"]).isEqualTo("reported")
            verify {
                auditLogger.log(
                    eventType = "CLIENT_ERROR",
                    userId = userId,
                    ipAddress = "10.0.0.1",
                    metadata = match {
                        it["errorMessage"] == "TypeError: Cannot read property" &&
                        it["componentStack"] == "at Component.render" &&
                        it["url"] == "/dashboard" &&
                        it["userAgent"] == "Mozilla/5.0"
                    }
                )
            }
        }

        @Test
        fun `long text is cut before it is saved`() {
            every { httpRequest.getAttribute("userId") } returns null
            every { httpRequest.remoteAddr } returns "127.0.0.1"
            val long = "a".repeat(5000)
            every { httpRequest.getHeader("User-Agent") } returns long

            controller.reportClientError(ClientErrorReport(message = long, componentStack = long, url = long), httpRequest)

            val cut = "a".repeat(2000)
            verify {
                auditLogger.log(any(), any(), any(), any(), match {
                    it["errorMessage"] == cut && it["componentStack"] == cut && it["url"] == cut && it["userAgent"] == cut
                })
            }
        }

        @Test
        fun `null userId logged correctly`() {
            every { httpRequest.getAttribute("userId") } returns null
            every { httpRequest.remoteAddr } returns "127.0.0.1"
            every { httpRequest.getHeader("User-Agent") } returns "TestAgent"

            val report = ClientErrorReport(message = "Error", url = "/page")

            val result = controller.reportClientError(report, httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            verify { auditLogger.log(eventType = "CLIENT_ERROR", userId = null, any(), any(), any()) }
        }

        @Test
        fun `null componentStack logged as empty string`() {
            every { httpRequest.getAttribute("userId") } returns null
            every { httpRequest.remoteAddr } returns "127.0.0.1"
            every { httpRequest.getHeader("User-Agent") } returns null

            val report = ClientErrorReport(message = "Error", componentStack = null, url = "/page")
            controller.reportClientError(report, httpRequest)

            verify {
                auditLogger.log(
                    eventType = "CLIENT_ERROR",
                    userId = null,
                    ipAddress = "127.0.0.1",
                    metadata = match {
                        it["componentStack"] == "" && it["userAgent"] == "unknown"
                    }
                )
            }
        }

        @Test
        fun `over the limit returns 429 and writes nothing`() {
            every { httpRequest.remoteAddr } returns "10.0.0.1"
            every { rateLimitService.tryConsumeClientError("10.0.0.1") } returns false

            val result = controller.reportClientError(ClientErrorReport(message = "Error", url = "/page"), httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(429)
            assertThat(result.body!!["status"]).isEqualTo("ignored")
            verify(exactly = 0) { auditLogger.log(any(), any(), any(), any(), any()) }
        }

        @Test
        fun `the page address is stored without its query and fragment`() {
            every { httpRequest.getAttribute("userId") } returns null
            every { httpRequest.getHeader("User-Agent") } returns null
            every { httpRequest.remoteAddr } returns "10.0.0.1"
            val urls = listOf("https://a.example/reset#token=s", "https://a.example/cancel?token=s")
            urls.forEach { controller.reportClientError(ClientErrorReport(message = "Error", url = it), httpRequest) }

            for (stored in listOf("https://a.example/reset", "https://a.example/cancel")) {
                verify { auditLogger.log(eventType = "CLIENT_ERROR", userId = null, ipAddress = any(), metadata = match { it["url"] == stored }) }
            }
        }
    }

    // ── DTOs ───────────────────────────────────────────────────────

    @Nested
    inner class DTOs {

        @Test
        fun `ClientErrorReport defaults`() {
            val report = ClientErrorReport(message = "err", url = "/u")
            assertThat(report.componentStack).isNull()
        }

        @Test
        fun `ClientErrorReport with all fields`() {
            val report = ClientErrorReport("msg", "stack", "/url")
            assertThat(report.message).isEqualTo("msg")
            assertThat(report.componentStack).isEqualTo("stack")
            assertThat(report.url).isEqualTo("/url")
        }
    }
}
