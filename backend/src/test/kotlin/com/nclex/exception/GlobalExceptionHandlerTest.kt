package com.nclex.exception

import ch.qos.logback.classic.Logger
import ch.qos.logback.classic.spi.ILoggingEvent
import ch.qos.logback.core.read.ListAppender
import com.nclex.audit.AuditLogger
import com.nclex.config.RateLimitService
import com.nclex.model.AuditLog
import io.mockk.*
import io.mockk.impl.annotations.MockK
import io.mockk.junit5.MockKExtension
import jakarta.servlet.http.HttpServletRequest
import org.assertj.core.api.Assertions.assertThat
import org.hibernate.exception.ConstraintViolationException
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.extension.ExtendWith
import org.slf4j.LoggerFactory
import org.slf4j.MDC
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.http.HttpStatus
import org.springframework.validation.BindingResult
import org.springframework.validation.FieldError
import org.springframework.web.bind.MethodArgumentNotValidException
import org.springframework.web.servlet.HandlerMapping
import java.sql.SQLException
import java.util.UUID

@ExtendWith(MockKExtension::class)
class GlobalExceptionHandlerTest {

    @MockK
    private lateinit var auditLogger: AuditLogger

    @MockK
    private lateinit var rateLimitService: RateLimitService

    @MockK
    private lateinit var request: HttpServletRequest

    private lateinit var handler: GlobalExceptionHandler

    private val testRequestId = "test-request-id-123"

    @BeforeEach
    fun setUp() {
        handler = GlobalExceptionHandler(auditLogger, rateLimitService, request)
        every { rateLimitService.takeErrorAudit(any()) } returns 5
        every { request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE) } returns "/api/test/{id}"

        every { request.getAttribute("userId") } returns null
        every { request.getAttribute("viewAsAdminId") } returns null
        every { request.getHeader("X-Real-IP") } returns null
        every { request.remoteAddr } returns "127.0.0.1"
        every { request.requestURI } returns "/api/test"
        every { request.method } returns "GET"
        every { auditLogger.log(any(), any(), any(), any(), any()) } returns AuditLog(eventType = "TEST")

        MDC.put("requestId", testRequestId)
    }

    @AfterEach
    fun tearDown() {
        MDC.clear()
    }

    @Test
    fun `over the audit limit the answer is the same and no row is written`() {
        every { rateLimitService.takeErrorAudit(any()) } returns null

        val refused = handler.handleNclexException(ValidationException("invalid field"))
        val failed = handler.handleGeneral(RuntimeException("boom"))

        assertThat(refused.statusCode).isEqualTo(HttpStatus.BAD_REQUEST)
        assertThat(refused.body!!.message).isEqualTo("invalid field")
        assertThat(failed.statusCode).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR)
        verify(exactly = 0) { auditLogger.log(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `audit limits are apart for each caller, kind of failure and endpoint`() {
        val userId = UUID.randomUUID()
        handler.handleNclexException(ValidationException("no"))
        handler.handleGeneral(RuntimeException("boom"))
        every { request.getAttribute("userId") } returns userId
        handler.handleNclexException(ValidationException("no"))

        verifyOrder {
            rateLimitService.takeErrorAudit("127.0.0.1 VALIDATION_ERROR /api/test/{id}")
            rateLimitService.takeErrorAudit("127.0.0.1 ERROR /api/test/{id}")
            rateLimitService.takeErrorAudit("$userId VALIDATION_ERROR /api/test/{id}")
        }
    }

    @Test
    fun `the last row before the limit says so, and quoted text is cut`() {
        every { rateLimitService.takeErrorAudit(any()) } returns 0

        handler.handleNclexException(ValidationException("a".repeat(5000)))

        verify {
            auditLogger.log(
                any(), any(), any(), any(),
                match { it["limitReached"] == true && it["message"] == "a".repeat(2000) }
            )
        }
    }

    // -- handleNclexException --

    @Test
    fun `handleNclexException - ValidationException returns 400 and VALIDATION_ERROR`() {
        val ex = ValidationException("invalid field")

        val response = handler.handleNclexException(ex)

        assertThat(response.statusCode).isEqualTo(HttpStatus.BAD_REQUEST)
        assertThat(response.body!!.error).isEqualTo("ValidationException")
        assertThat(response.body!!.message).isEqualTo("invalid field")
        assertThat(response.body!!.requestId).isEqualTo(testRequestId)

        verify {
            auditLogger.log(
                eventType = "VALIDATION_ERROR",
                userId = null,
                ipAddress = "127.0.0.1",
                metadata = match { it["errorType"] == "ValidationException" }
            )
        }
    }

    @Test
    fun `handleNclexException - UnauthorizedException returns 401 and AUTH_FAILURE`() {
        val ex = UnauthorizedException("bad creds")

        val response = handler.handleNclexException(ex)

        assertThat(response.statusCode).isEqualTo(HttpStatus.UNAUTHORIZED)
        assertThat(response.body!!.error).isEqualTo("UnauthorizedException")

        verify {
            auditLogger.log(
                eventType = "AUTH_FAILURE",
                userId = null,
                ipAddress = "127.0.0.1",
                metadata = any()
            )
        }
    }

    @Test
    fun `handleNclexException - ForbiddenException returns 403 and AUTH_FAILURE`() {
        val ex = ForbiddenException("no access")

        val response = handler.handleNclexException(ex)

        assertThat(response.statusCode).isEqualTo(HttpStatus.FORBIDDEN)

        verify {
            auditLogger.log(
                eventType = "AUTH_FAILURE",
                userId = null,
                ipAddress = any(),
                metadata = any()
            )
        }
    }

    @Test
    fun `handleNclexException - NotFoundException returns 404 and NOT_FOUND_ERROR`() {
        val ex = NotFoundException("resource gone")

        val response = handler.handleNclexException(ex)

        assertThat(response.statusCode).isEqualTo(HttpStatus.NOT_FOUND)

        verify {
            auditLogger.log(
                eventType = "NOT_FOUND_ERROR",
                userId = null,
                ipAddress = any(),
                metadata = any()
            )
        }
    }

    @Test
    fun `handleNclexException - ConflictException returns 409 and CONFLICT_ERROR`() {
        val ex = ConflictException("duplicate entry")

        val response = handler.handleNclexException(ex)

        assertThat(response.statusCode).isEqualTo(HttpStatus.CONFLICT)

        verify {
            auditLogger.log(
                eventType = "CONFLICT_ERROR",
                userId = null,
                ipAddress = any(),
                metadata = any()
            )
        }
    }

    @Test
    fun `handleNclexException - RateLimitException returns 429 and RATE_LIMIT_HIT`() {
        val ex = RateLimitException()

        val response = handler.handleNclexException(ex)

        assertThat(response.statusCode).isEqualTo(HttpStatus.TOO_MANY_REQUESTS)

        verify {
            auditLogger.log(
                eventType = "RATE_LIMIT_HIT",
                userId = null,
                ipAddress = any(),
                metadata = any()
            )
        }
    }

    @Test
    fun `handleNclexException - ExternalServiceException returns 502 and EXTERNAL_SERVICE_ERROR`() {
        val ex = ExternalServiceException("claude down")

        val response = handler.handleNclexException(ex)

        assertThat(response.statusCode).isEqualTo(HttpStatus.BAD_GATEWAY)

        verify {
            auditLogger.log(
                eventType = "EXTERNAL_SERVICE_ERROR",
                userId = null,
                ipAddress = any(),
                metadata = any()
            )
        }
    }

    @Test
    fun `handleNclexException - includes userId from request attribute when present`() {
        val userId = UUID.randomUUID()
        every { request.getAttribute("userId") } returns userId

        val ex = ValidationException("test")
        handler.handleNclexException(ex)

        verify {
            auditLogger.log(
                eventType = "VALIDATION_ERROR",
                userId = userId,
                ipAddress = any(),
                metadata = any()
            )
        }
    }

    @Test
    fun `handleNclexException - metadata includes requestPath, method, httpStatus, requestId`() {
        val ex = NotFoundException("missing")

        handler.handleNclexException(ex)

        verify {
            auditLogger.log(
                eventType = "NOT_FOUND_ERROR",
                userId = null,
                ipAddress = "127.0.0.1",
                metadata = match {
                    it["requestPath"] == "/api/test" &&
                    it["requestMethod"] == "GET" &&
                    it["httpStatus"] == 404 &&
                    it["requestId"] == testRequestId
                }
            )
        }
    }

    @Test
    fun `handleNclexException - fallback UUID when MDC requestId is absent`() {
        MDC.remove("requestId")

        val ex = ValidationException("test")
        val response = handler.handleNclexException(ex)

        assertThat(response.body!!.requestId).isNotBlank()
        // Verify it looks like a UUID
        assertThat(response.body!!.requestId).matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
    }

    // -- handleValidation --

    @Test
    fun `handleValidation - formats field errors and returns 400`() {
        val bindingResult = mockk<BindingResult>()
        val fieldErrors = listOf(
            FieldError("obj", "email", "must not be blank"),
            FieldError("obj", "password", "too short")
        )
        every { bindingResult.fieldErrors } returns fieldErrors

        val ex = mockk<MethodArgumentNotValidException>()
        every { ex.bindingResult } returns bindingResult

        val response = handler.handleValidation(ex)

        assertThat(response.statusCode).isEqualTo(HttpStatus.BAD_REQUEST)
        assertThat(response.body!!.error).isEqualTo("ValidationException")
        assertThat(response.body!!.message).contains("email: must not be blank")
        assertThat(response.body!!.message).contains("password: too short")
        assertThat(response.body!!.requestId).isEqualTo(testRequestId)
    }

    @Test
    fun `handleValidation - fallback UUID when MDC requestId absent`() {
        MDC.remove("requestId")

        val bindingResult = mockk<BindingResult>()
        every { bindingResult.fieldErrors } returns emptyList()
        val ex = mockk<MethodArgumentNotValidException>()
        every { ex.bindingResult } returns bindingResult

        val response = handler.handleValidation(ex)

        assertThat(response.body!!.requestId).matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
    }

    // -- handleGeneral --

    @Test
    fun `handleGeneral - returns 500 with generic message and never exposes details`() {
        val ex = RuntimeException("secret internal details")

        val response = handler.handleGeneral(ex)

        assertThat(response.statusCode).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR)
        assertThat(response.body!!.error).isEqualTo("InternalServerError")
        assertThat(response.body!!.message).isEqualTo("An unexpected error occurred")
        assertThat(response.body!!.message).doesNotContain("secret internal details")
    }

    @Test
    fun `handleGeneral - audit logs with ERROR event type`() {
        val ex = RuntimeException("kaboom")

        handler.handleGeneral(ex)

        verify {
            auditLogger.log(
                eventType = "ERROR",
                userId = null,
                ipAddress = "127.0.0.1",
                metadata = match {
                    it["errorType"] == "RuntimeException" &&
                    it["httpStatus"] == 500 &&
                    it["requestId"] == testRequestId &&
                    it.containsKey("stackTraceHash")
                }
            )
        }
    }

    @Test
    fun `handleGeneral - includes stackTraceHash in metadata`() {
        val ex = RuntimeException("test")

        handler.handleGeneral(ex)

        verify {
            auditLogger.log(
                eventType = "ERROR",
                userId = null,
                ipAddress = any(),
                metadata = match { it.containsKey("stackTraceHash") && it["stackTraceHash"] != "unknown" }
            )
        }
    }

    @Test
    fun `handleGeneral - exception with no stack trace uses unknown hash`() {
        val ex = object : Exception("no stack") {
            override fun getStackTrace(): Array<StackTraceElement> = emptyArray()
        }

        handler.handleGeneral(ex)

        verify {
            auditLogger.log(
                eventType = "ERROR",
                userId = null,
                ipAddress = any(),
                metadata = match { it["stackTraceHash"] == "unknown" }
            )
        }
    }

    @Test
    fun `handleGeneral - exception with null message uses No message fallback`() {
        val ex = object : Exception(null as String?) {}

        handler.handleGeneral(ex)

        verify {
            auditLogger.log(
                eventType = "ERROR",
                userId = null,
                ipAddress = any(),
                metadata = match { it["message"] == "No message" }
            )
        }
    }

    @Test
    fun `handleGeneral - fallback UUID when MDC requestId absent`() {
        MDC.remove("requestId")

        val ex = RuntimeException("test")
        val response = handler.handleGeneral(ex)

        assertThat(response.body!!.requestId).matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
    }

    @Test
    fun `handleNclexException - account deletion exceptions map to 403 and 410`() {
        val pending = handler.handleNclexException(AccountPendingDeletionException("pending"))
        val gone = handler.handleNclexException(GoneException("too late"))

        assertThat(pending.statusCode.value()).isEqualTo(403)
        assertThat(pending.body!!.error).isEqualTo("AccountPendingDeletionException")
        assertThat(gone.statusCode.value()).isEqualTo(410)
        assertThat(gone.body!!.error).isEqualTo("GoneException")
    }

    @Test
    fun `handleNclexException - a deactivated account maps to 403`() {
        val response = handler.handleNclexException(AccountDeactivatedException())

        assertThat(response.statusCode.value()).isEqualTo(403)
        assertThat(response.body!!.error).isEqualTo("AccountDeactivatedException")
    }

    @Test
    fun `handleGeneral - a broken constraint's text is kept out of the audit log and the server log`() {
        val sql = SQLException("Key (email)=(someone@example.com) already exists.")
        val ex = RuntimeException(
            "wrapped someone@example.com",
            DataIntegrityViolationException(sql.message!!, ConstraintViolationException("duplicate key", sql, "users_email_key"))
        )
        val logger = LoggerFactory.getLogger(GlobalExceptionHandler::class.java) as Logger
        val appender = ListAppender<ILoggingEvent>().apply { start() }
        logger.addAppender(appender)
        try {
            handler.handleGeneral(ex)
        } finally {
            logger.detachAppender(appender)
        }

        val event = appender.list.single()
        assertThat(event.formattedMessage).contains("RuntimeException", "users_email_key").doesNotContain("@")
        assertThat(event.throwableProxy).isNull()
        verify {
            auditLogger.log(
                eventType = "ERROR",
                userId = null,
                ipAddress = "127.0.0.1",
                metadata = match {
                    it["constraint"] == "users_email_key" && it.containsKey("stackTraceHash") &&
                        !it.values.joinToString().contains("@")
                }
            )
        }
    }
}
