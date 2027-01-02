package com.nclex.config

import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.exception.ErrorResponse
import jakarta.servlet.FilterChain
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.slf4j.MDC
import org.springframework.core.Ordered
import org.springframework.core.annotation.Order
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpStatus
import org.springframework.http.MediaType
import org.springframework.stereotype.Component
import org.springframework.web.filter.OncePerRequestFilter
import org.springframework.web.util.UrlPathHelper
import java.util.UUID

private const val SIGNED_OUT_LIMIT = 16L * 1024
// A component stack from a deep page runs to many kilobytes.
private const val ERROR_REPORT_LIMIT = 64L * 1024

/**
 * Caps the bodies of endpoints open without login, which would otherwise be parsed whole before any check:
 * a few dozen large ones at once can fill the heap. nginx.conf has the same limits.
 */
@Component
// After RequestIdFilter, and before Spring Security and any filter that reads the body.
@Order(Ordered.HIGHEST_PRECEDENCE + 1)
class BodySizeLimitFilter(private val objectMapper: ObjectMapper) : OncePerRequestFilter() {

    override fun doFilterInternal(
        request: HttpServletRequest,
        response: HttpServletResponse,
        filterChain: FilterChain
    ) {
        val limit = limitFor(request)
        val length = request.contentLengthLong
        when {
            limit == null -> filterChain.doFilter(request, response)
            length > limit ->
                refuse(response, HttpStatus.PAYLOAD_TOO_LARGE, "PayloadTooLarge", "The request is too large.")
            // A chunked body's size is only known once it has been read.
            length < 0 && request.getHeader(HttpHeaders.TRANSFER_ENCODING) != null ->
                refuse(response, HttpStatus.LENGTH_REQUIRED, "LengthRequired", "The request must state its length.")
            else -> filterChain.doFilter(request, response)
        }
    }

    private fun limitFor(request: HttpServletRequest): Long? {
        // Decoded and normalised, as the handlers are matched.
        val path = UrlPathHelper.defaultInstance.getPathWithinApplication(request)
        return when {
            path.startsWith("/api/auth/") || path == "/api/account/cancel-deletion" -> SIGNED_OUT_LIMIT
            path.startsWith("/api/errors/") -> ERROR_REPORT_LIMIT
            else -> null
        }
    }

    private fun refuse(response: HttpServletResponse, status: HttpStatus, error: String, message: String) {
        response.status = status.value()
        response.contentType = MediaType.APPLICATION_JSON_VALUE
        val requestId = MDC.get("requestId") ?: UUID.randomUUID().toString()
        objectMapper.writeValue(response.outputStream, ErrorResponse(error, message, requestId))
    }
}
