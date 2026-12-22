package com.nclex.config

import com.nclex.exception.UnauthorizedException
import jakarta.servlet.http.HttpServletRequest
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.UUID

// Width of audit_log.ip_address; a longer value would make the audit insert fail.
private const val MAX_IP_LENGTH = 45

/**
 * Resolves the client IP address from the request, checking X-Forwarded-For
 * header first (for requests behind a reverse proxy), falling back to remoteAddr.
 * The header is client-controlled, so the result is capped at [MAX_IP_LENGTH].
 */
fun resolveClientIp(request: HttpServletRequest): String {
    val forwarded = request.getHeader("X-Forwarded-For")
    val ip = if (!forwarded.isNullOrBlank()) {
        // X-Forwarded-For can contain multiple IPs: "client, proxy1, proxy2"
        // The first IP is the original client
        forwarded.split(",").first().trim()
    } else {
        request.remoteAddr ?: "unknown"
    }
    return ip.take(MAX_IP_LENGTH)
}

/**
 * Resolves the authenticated user's id from the request's "userId" attribute.
 * Accepts either a UUID instance (set directly by some filters) or a String
 * representation (set by others), since the attribute's shape isn't uniform
 * across the auth filter chain.
 */
fun extractUserId(request: HttpServletRequest): UUID {
    return when (val raw = request.getAttribute("userId")) {
        is UUID -> raw
        is String -> runCatching { UUID.fromString(raw) }.getOrNull()
            ?: throw UnauthorizedException()
        else -> throw UnauthorizedException()
    }
}

/**
 * Parses the client's IANA time zone (e.g. America/New_York). Browsers can send zones Java doesn't
 * know ("Etc/Unknown", or one newer than its tzdata), so those count as UTC.
 */
fun parseZone(value: String): ZoneId =
    runCatching { ZoneId.of(value) }.getOrDefault(ZoneOffset.UTC)
