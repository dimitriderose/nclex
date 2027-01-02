package com.nclex.config

import com.nclex.exception.UnauthorizedException
import jakarta.servlet.http.HttpServletRequest
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.UUID

// Width of audit_log.ip_address; a longer value would make the audit insert fail.
private const val MAX_IP_LENGTH = 45

/**
 * The client's address, which per-IP rate limits key on: the X-Real-IP the proxy in front sets.
 * X-Forwarded-For is not read here, but the remoteAddr fallback can reflect it
 * (forward-headers-strategy NATIVE); that only applies to requests that skipped the proxy.
 * Capped at [MAX_IP_LENGTH].
 */
fun resolveClientIp(request: HttpServletRequest): String {
    val ip = request.getHeader("X-Real-IP")?.trim()?.ifEmpty { null }
        ?: request.remoteAddr
        ?: "unknown"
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

/** At most [limit] characters, never half of a surrogate pair. */
fun String.cappedAt(limit: Int): String = when {
    length <= limit -> this
    this[limit - 1].isHighSurrogate() -> take(limit - 1)
    else -> take(limit)
}
