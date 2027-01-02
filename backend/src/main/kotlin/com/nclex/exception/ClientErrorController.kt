package com.nclex.exception

import com.nclex.audit.AuditLogger
import com.nclex.audit.MAX_ERROR_TEXT_LENGTH
import com.nclex.config.RateLimitService
import com.nclex.config.cappedAt
import com.nclex.config.resolveClientIp
import jakarta.servlet.http.HttpServletRequest
import org.springframework.http.HttpStatus
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*
import java.util.UUID

data class ClientErrorReport(
    val message: String,
    val componentStack: String? = null,
    val url: String
)

@RestController
@RequestMapping("/api/errors")
class ClientErrorController(
    private val auditLogger: AuditLogger,
    private val rateLimitService: RateLimitService
) {
    @PostMapping("/report")
    fun reportClientError(
        @RequestBody report: ClientErrorReport,
        request: HttpServletRequest
    ): ResponseEntity<Map<String, String>> {
        val ip = resolveClientIp(request)
        // Answered here: a thrown RateLimitException would write an audit row of its own.
        if (!rateLimitService.tryConsumeClientError(ip)) {
            return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS).body(mapOf("status" to "ignored"))
        }
        auditLogger.log(
            eventType = "CLIENT_ERROR",
            userId = request.getAttribute("userId") as? UUID,
            ipAddress = ip,
            metadata = mapOf(
                "errorMessage" to report.message.cappedAt(MAX_ERROR_TEXT_LENGTH),
                "componentStack" to (report.componentStack ?: "").cappedAt(MAX_ERROR_TEXT_LENGTH),
                // An emailed link's token sits in the query or fragment.
                "url" to report.url.substringBefore('#').substringBefore('?').cappedAt(MAX_ERROR_TEXT_LENGTH),
                "userAgent" to (request.getHeader("User-Agent") ?: "unknown").cappedAt(MAX_ERROR_TEXT_LENGTH)
            )
        )
        return ResponseEntity.ok(mapOf("status" to "reported"))
    }
}
