package com.nclex.auth

import io.jsonwebtoken.Claims
import io.jsonwebtoken.Jwts
import io.jsonwebtoken.security.Keys
import jakarta.servlet.http.HttpServletResponse
import org.springframework.beans.factory.annotation.Value
import org.springframework.http.ResponseCookie
import org.springframework.stereotype.Component
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.*
import javax.crypto.SecretKey

data class ViewAsToken(val token: String, val expiresAt: Instant)

@Component
class JwtUtil(
    @Value("\${nclex.jwt.secret}") private val secret: String,
    @Value("\${nclex.jwt.expiration-ms}") private val expirationMs: Long,
    @Value("\${nclex.jwt.refresh-expiration-ms}") private val refreshExpirationMs: Long
) {

    companion object {
        const val COOKIE_NAME = "nclex_token"
        const val REFRESH_COOKIE_NAME = "nclex_refresh"

        // Claims of emailed link tokens. Access tokens never carry a purpose.
        const val PURPOSE_CLAIM = "purpose"
        const val RESET_PURPOSE = "password-reset"
        const val CANCEL_DELETION_PURPOSE = "cancel-deletion"
        const val RESET_VERSION_CLAIM = "resetVersion"
        const val DELETION_AT_CLAIM = "deletionAt"

        // An admin's read-only look as a student; the subject is the student.
        const val VIEW_AS_PURPOSE = "view-as"
        const val ADMIN_ID_CLAIM = "adminId"
        private const val VIEW_AS_EXPIRATION_SECONDS = 900L
        private const val RESET_EXPIRATION_MS = 3_600_000L
    }

    // Checked here, so that the server does not start with a secret others could know.
    init {
        requireUsableJwtSecret(secret)
    }

    private val key: SecretKey = Keys.hmacShaKeyFor(secret.toByteArray())

    fun getRefreshExpirationMs(): Long = refreshExpirationMs

    fun createToken(userId: UUID, email: String, role: String, tokenVersion: Int): String {
        val now = Date()
        return Jwts.builder()
            .subject(userId.toString())
            .claim("email", email)
            .claim("role", role)
            .claim("tokenVersion", tokenVersion)
            .issuedAt(now)
            .expiration(Date(now.time + expirationMs))
            .signWith(key)
            .compact()
    }

    fun createPasswordResetToken(userId: UUID, tokenVersion: Int): String {
        val now = Date()
        return Jwts.builder()
            .subject(userId.toString())
            .claim(PURPOSE_CLAIM, RESET_PURPOSE)
            .claim(RESET_VERSION_CLAIM, tokenVersion)
            .issuedAt(now)
            .expiration(Date(now.time + RESET_EXPIRATION_MS))
            .signWith(key)
            .compact()
    }

    fun createCancelDeletionToken(userId: UUID, deletionScheduledAt: Instant): String {
        return Jwts.builder()
            .subject(userId.toString())
            .claim(PURPOSE_CLAIM, CANCEL_DELETION_PURPOSE)
            .claim(DELETION_AT_CLAIM, deletionScheduledAt.toEpochMilli())
            .issuedAt(Date())
            .expiration(Date.from(deletionScheduledAt))
            .signWith(key)
            .compact()
    }

    fun createViewAsToken(studentId: UUID, adminId: UUID): ViewAsToken {
        // Whole seconds, which is all a token's expiry holds.
        val now = Instant.now().truncatedTo(ChronoUnit.SECONDS)
        val expiresAt = now.plusSeconds(VIEW_AS_EXPIRATION_SECONDS)
        val token = Jwts.builder()
            .subject(studentId.toString())
            .claim(PURPOSE_CLAIM, VIEW_AS_PURPOSE)
            .claim(ADMIN_ID_CLAIM, adminId.toString())
            .issuedAt(Date.from(now))
            .expiration(Date.from(expiresAt))
            .signWith(key)
            .compact()
        return ViewAsToken(token, expiresAt)
    }

    fun validateViewAsToken(token: String): Claims? =
        parseClaims(token)?.takeIf { it[PURPOSE_CLAIM] == VIEW_AS_PURPOSE }

    /** Access tokens only: a signed link token must never work as a login. */
    fun validateToken(token: String): Claims? =
        parseClaims(token)?.takeIf { it[PURPOSE_CLAIM] == null }

    fun validatePasswordResetToken(token: String): Claims? =
        parseClaims(token)?.takeIf { it[PURPOSE_CLAIM] == RESET_PURPOSE }

    fun validateCancelDeletionToken(token: String): Claims? =
        parseClaims(token)?.takeIf { it[PURPOSE_CLAIM] == CANCEL_DELETION_PURPOSE }

    private fun parseClaims(token: String): Claims? {
        return try {
            Jwts.parser()
                .verifyWith(key)
                .build()
                .parseSignedClaims(token)
                .payload
        } catch (e: Exception) {
            null
        }
    }

    fun addTokenCookie(response: HttpServletResponse, token: String) {
        val cookie = ResponseCookie.from(COOKIE_NAME, token)
            .httpOnly(true)
            .secure(true)
            .path("/")
            .maxAge(expirationMs / 1000)
            .sameSite("Strict")
            .build()
        response.addHeader("Set-Cookie", cookie.toString())
    }

    fun clearTokenCookie(response: HttpServletResponse) {
        val cookie = ResponseCookie.from(COOKIE_NAME, "")
            .httpOnly(true)
            .secure(true)
            .path("/")
            .maxAge(0)
            .sameSite("Strict")
            .build()
        response.addHeader("Set-Cookie", cookie.toString())
    }

    fun addRefreshCookie(response: HttpServletResponse, token: String) {
        val cookie = ResponseCookie.from(REFRESH_COOKIE_NAME, token)
            .httpOnly(true)
            .secure(true)
            .path("/api/auth")
            .maxAge(refreshExpirationMs / 1000)
            .sameSite("Strict")
            .build()
        response.addHeader("Set-Cookie", cookie.toString())
    }

    fun clearRefreshCookie(response: HttpServletResponse) {
        val cookie = ResponseCookie.from(REFRESH_COOKIE_NAME, "")
            .httpOnly(true)
            .secure(true)
            .path("/api/auth")
            .maxAge(0)
            .sameSite("Strict")
            .build()
        response.addHeader("Set-Cookie", cookie.toString())
    }
}
