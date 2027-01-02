package com.nclex.exception

import com.nclex.auth.AGE_REQUIRED
import com.nclex.audit.AuditLogger
import com.nclex.auth.VIEW_AS_ADMIN_ATTRIBUTE
import com.nclex.config.resolveClientIp
import jakarta.servlet.http.HttpServletRequest
import org.hibernate.exception.ConstraintViolationException
import org.slf4j.LoggerFactory
import org.slf4j.MDC
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.http.ResponseEntity
import org.springframework.http.converter.HttpMessageNotReadableException
import org.springframework.web.bind.MethodArgumentNotValidException
import org.springframework.web.bind.annotation.ExceptionHandler
import org.springframework.web.bind.annotation.RestControllerAdvice
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException
import java.util.UUID

data class ErrorResponse(
    val error: String,
    val message: String,
    val requestId: String
)

@RestControllerAdvice
class GlobalExceptionHandler(
    private val auditLogger: AuditLogger,
    private val request: HttpServletRequest
) {

    private val logger = LoggerFactory.getLogger(javaClass)

    @ExceptionHandler(NclexException::class)
    fun handleNclexException(ex: NclexException): ResponseEntity<ErrorResponse> {
        val requestId = MDC.get("requestId") ?: UUID.randomUUID().toString()
        logger.warn("[{}] {} - {}", requestId, ex::class.simpleName, ex.message)

        val eventType = when (ex) {
            is ValidationException -> "VALIDATION_ERROR"
            is UnauthorizedException -> "AUTH_FAILURE"
            is UnknownPasskeyException -> "AUTH_FAILURE"
            is ForbiddenException -> "AUTH_FAILURE"
            is WrongCodeException -> "AUTH_FAILURE"
            is SecondStepExpiredException -> "AUTH_FAILURE"
            is AccountPendingDeletionException -> "AUTH_FAILURE"
            is AccountDeactivatedException -> "AUTH_FAILURE"
            is AccountAwaitingApprovalException -> "AUTH_FAILURE"
            is SignUpLinkException -> "AUTH_FAILURE"
            is GoneException -> "GONE_ERROR"
            is RateLimitException -> "RATE_LIMIT_HIT"
            is NotFoundException -> "NOT_FOUND_ERROR"
            is ConflictException -> "CONFLICT_ERROR"
            is ExternalServiceException -> "EXTERNAL_SERVICE_ERROR"
        }

        auditLogger.log(
            eventType = eventType,
            userId = request.getAttribute("userId") as? UUID,
            actorId = request.getAttribute(VIEW_AS_ADMIN_ATTRIBUTE) as? UUID,
            ipAddress = resolveClientIp(request),
            metadata = mapOf(
                "errorType" to (ex::class.simpleName ?: "Unknown"),
                "message" to ex.message,
                "requestPath" to request.requestURI,
                "requestMethod" to request.method,
                "httpStatus" to ex.status.value(),
                "requestId" to requestId
            )
        )

        return ResponseEntity.status(ex.status).body(
            ErrorResponse(
                error = ex::class.simpleName ?: "Error",
                message = ex.message,
                requestId = requestId
            )
        )
    }

    @ExceptionHandler(MethodArgumentNotValidException::class)
    fun handleValidation(ex: MethodArgumentNotValidException): ResponseEntity<ErrorResponse> {
        val requestId = MDC.get("requestId") ?: UUID.randomUUID().toString()
        val message = ex.bindingResult.fieldErrors
            // The age refusal is shown to the student as it is.
            .joinToString("; ") {
                if (it.defaultMessage == AGE_REQUIRED) AGE_REQUIRED else "${it.field}: ${it.defaultMessage}"
            }
        return ResponseEntity.badRequest().body(
            ErrorResponse(
                error = "ValidationException",
                message = message,
                requestId = requestId
            )
        )
    }

    /** A request that cannot be read is the sender's mistake. The details may quote what was sent. */
    @ExceptionHandler(HttpMessageNotReadableException::class, MethodArgumentTypeMismatchException::class)
    fun handleUnreadable(): ResponseEntity<ErrorResponse> {
        val requestId = MDC.get("requestId") ?: UUID.randomUUID().toString()
        return ResponseEntity.badRequest().body(
            ErrorResponse(
                error = "ValidationException",
                message = "Invalid request",
                requestId = requestId
            )
        )
    }

    @ExceptionHandler(Exception::class)
    fun handleGeneral(ex: Exception): ResponseEntity<ErrorResponse> {
        val requestId = MDC.get("requestId") ?: UUID.randomUUID().toString()
        val stackTraceHash = ex.stackTrace.firstOrNull()?.let {
            "${it.className}:${it.methodName}:${it.lineNumber}".hashCode().toString(16)
        } ?: "unknown"
        val errorType = ex::class.simpleName ?: "Unknown"

        // A broken constraint's text can quote what is stored, so neither it nor the trace is kept.
        val causes = generateSequence<Throwable>(ex) { it.cause }.take(20).toList()
        val constraint = causes.filterIsInstance<ConstraintViolationException>().firstOrNull()?.constraintName
        val quotesData = causes.any { it is DataIntegrityViolationException || it is ConstraintViolationException }
        val detail = if (quotesData) {
            logger.error(
                "[{}] Unhandled {} (stackTraceHash {}, constraint {})",
                requestId, errorType, stackTraceHash, constraint ?: "unknown"
            )
            constraint?.let { mapOf("constraint" to it) } ?: emptyMap()
        } else {
            logger.error("[{}] Unhandled exception", requestId, ex)
            mapOf("message" to (ex.message ?: "No message"))
        }

        auditLogger.log(
            eventType = "ERROR",
            userId = request.getAttribute("userId") as? UUID,
            actorId = request.getAttribute(VIEW_AS_ADMIN_ATTRIBUTE) as? UUID,
            ipAddress = resolveClientIp(request),
            metadata = mapOf(
                "errorType" to errorType,
                "requestPath" to request.requestURI,
                "requestMethod" to request.method,
                "httpStatus" to 500,
                "requestId" to requestId,
                "stackTraceHash" to stackTraceHash
            ) + detail
        )

        return ResponseEntity.internalServerError().body(
            ErrorResponse(
                error = "InternalServerError",
                message = "An unexpected error occurred",
                requestId = requestId
            )
        )
    }
}
