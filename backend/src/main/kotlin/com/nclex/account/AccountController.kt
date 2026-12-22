package com.nclex.account

import com.nclex.audit.AuditLogger
import com.nclex.auth.AuthResponse
import com.nclex.auth.AuthService
import com.nclex.auth.JwtUtil
import com.nclex.config.RateLimitService
import com.nclex.config.extractUserId
import com.nclex.config.resolveClientIp
import com.nclex.email.AccountEmails
import com.nclex.exception.RateLimitException
import com.nclex.exception.ValidationException
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*
import java.time.Instant

data class ChangePasswordRequest(
    val currentPassword: String,
    val newPassword: String
)

data class DeleteAccountRequest(
    val confirmEmail: String
)

data class DeleteAccountResponse(
    val deletionScheduledAt: Instant,
    val emailAvailable: Boolean
)

/** Either [token] (from the emailed link) or [email] and [password]. */
data class CancelDeletionRequest(
    val token: String? = null,
    val email: String? = null,
    val password: String? = null
)

@RestController
@RequestMapping("/api/account")
class AccountController(
    private val accountService: AccountService,
    private val authService: AuthService,
    private val jwtUtil: JwtUtil,
    private val rateLimitService: RateLimitService,
    private val auditLogger: AuditLogger,
    private val accountEmails: AccountEmails
) {

    @PutMapping("/password")
    fun changePassword(
        @RequestBody request: ChangePasswordRequest,
        httpRequest: HttpServletRequest,
        response: HttpServletResponse
    ): ResponseEntity<AuthResponse> {
        val userId = extractUserId(httpRequest)
        if (!rateLimitService.tryConsumePasswordCheck(userId.toString())) {
            throw RateLimitException("Too many password attempts. Try again later.")
        }

        val user = accountService.changePassword(userId, request.currentPassword, request.newPassword)

        // Every session was revoked; give this device a new one.
        // Logged first: the password has changed even if the new session is refused.
        auditLogger.log("AUTH_PASSWORD_CHANGED", user.id, ipAddress = resolveClientIp(httpRequest))
        val refreshToken = authService.createRefreshToken(user)
        jwtUtil.addTokenCookie(response, jwtUtil.createToken(user.id, user.email, user.role.name, user.tokenVersion))
        jwtUtil.addRefreshCookie(response, refreshToken.token)
        return ResponseEntity.ok(AuthResponse("Password changed. Other devices have been signed out."))
    }

    @PostMapping("/delete")
    fun requestDeletion(
        @RequestBody request: DeleteAccountRequest,
        httpRequest: HttpServletRequest,
        response: HttpServletResponse
    ): ResponseEntity<DeleteAccountResponse> {
        val user = accountService.requestDeletion(extractUserId(httpRequest), request.confirmEmail)
        val scheduledAt = checkNotNull(user.deletionScheduledAt)

        jwtUtil.clearTokenCookie(response)
        jwtUtil.clearRefreshCookie(response)
        accountEmails.sendDeletionConfirmation(user.id, user.email, scheduledAt)
        auditLogger.log("AUTH_DELETION_REQUESTED", user.id, ipAddress = resolveClientIp(httpRequest))

        return ResponseEntity.ok(DeleteAccountResponse(scheduledAt, accountEmails.available))
    }

    @PostMapping("/cancel-deletion")
    fun cancelDeletion(
        @RequestBody request: CancelDeletionRequest,
        httpRequest: HttpServletRequest
    ): ResponseEntity<AuthResponse> {
        val clientIp = resolveClientIp(httpRequest)
        if (!rateLimitService.tryConsumeLogin(clientIp)) {
            throw RateLimitException("Too many attempts. Try again later.")
        }

        val user = when {
            !request.token.isNullOrBlank() -> accountService.cancelDeletion(request.token)
            !request.email.isNullOrBlank() && !request.password.isNullOrEmpty() ->
                accountService.cancelDeletion(request.email, request.password)
            else -> throw ValidationException("Provide a cancellation link token, or your email and password")
        }

        auditLogger.log("AUTH_DELETION_CANCELLED", user.id, ipAddress = clientIp)
        return ResponseEntity.ok(AuthResponse("Account deletion cancelled. You can sign in again."))
    }
}
