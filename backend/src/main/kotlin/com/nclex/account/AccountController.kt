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
import com.nclex.model.QuestionMode
import com.nclex.model.User
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

data class ChangePasswordRequest(
    val currentPassword: String,
    val newPassword: String
)

data class ChangeEmailRequest(
    val currentPassword: String,
    val newEmail: String
)

data class ChangeEmailResponse(
    val message: String,
    val email: String,
    val emailAvailable: Boolean
)

data class ProfileRequest(val displayName: String? = null)

data class ProfileResponse(val displayName: String?)

// Parsed by the service: binding an unknown value to the enum would answer 500.
data class QuestionModeRequest(val questionMode: String? = null)

data class QuestionModeResponse(val questionMode: QuestionMode)

data class PrivacyNoticeRequest(val date: String? = null)

data class PrivacyNoticeResponse(val privacyNoticeDate: LocalDate?)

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
        limitPasswordChecks(userId)

        val user = accountService.changePassword(userId, request.currentPassword, request.newPassword)

        // Every session was revoked; give this device a new one.
        // Logged first: the password has changed even if the new session is refused.
        auditLogger.log("AUTH_PASSWORD_CHANGED", user.id, ipAddress = resolveClientIp(httpRequest))
        startNewSession(user, response)
        return ResponseEntity.ok(AuthResponse("Password changed. Other devices have been signed out."))
    }

    @PutMapping("/email")
    fun changeEmail(
        @RequestBody request: ChangeEmailRequest,
        httpRequest: HttpServletRequest,
        response: HttpServletResponse
    ): ResponseEntity<ChangeEmailResponse> {
        val userId = extractUserId(httpRequest)
        limitPasswordChecks(userId)

        val (user, oldEmail) = accountService.changeEmail(userId, request.currentPassword, request.newEmail)

        // As for a password change, logged before the new session. No addresses are logged.
        auditLogger.log("AUTH_EMAIL_CHANGED", user.id, ipAddress = resolveClientIp(httpRequest))
        accountEmails.sendEmailChanged(user.id, oldEmail)
        startNewSession(user, response)
        return ResponseEntity.ok(
            ChangeEmailResponse(
                "Email changed. Other devices have been signed out.",
                user.email,
                accountEmails.available
            )
        )
    }

    @PutMapping("/profile")
    fun updateProfile(
        @RequestBody request: ProfileRequest,
        httpRequest: HttpServletRequest
    ): ResponseEntity<ProfileResponse> {
        val user = accountService.updateDisplayName(extractUserId(httpRequest), request.displayName)
        return ResponseEntity.ok(ProfileResponse(user.displayName))
    }

    @PutMapping("/question-mode")
    fun updateQuestionMode(
        @RequestBody request: QuestionModeRequest,
        httpRequest: HttpServletRequest
    ): ResponseEntity<QuestionModeResponse> {
        val user = accountService.updateQuestionMode(extractUserId(httpRequest), request.questionMode)
        return ResponseEntity.ok(QuestionModeResponse(user.questionMode))
    }

    // Closing a notice is not audited.
    @PutMapping("/privacy-notice")
    fun closePrivacyNotice(
        @RequestBody request: PrivacyNoticeRequest,
        httpRequest: HttpServletRequest
    ): ResponseEntity<PrivacyNoticeResponse> {
        val user = accountService.closePrivacyNotice(extractUserId(httpRequest), request.date)
        return ResponseEntity.ok(PrivacyNoticeResponse(user.privacyNoticeDate))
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

    private fun limitPasswordChecks(userId: UUID) {
        if (!rateLimitService.tryConsumePasswordCheck(userId.toString())) {
            throw RateLimitException("Too many password attempts. Try again later.")
        }
    }

    private fun startNewSession(user: User, response: HttpServletResponse) {
        val refreshToken = authService.createRefreshToken(user)
        jwtUtil.addTokenCookie(response, jwtUtil.createToken(user.id, user.email, user.role.name, user.tokenVersion))
        jwtUtil.addRefreshCookie(response, refreshToken.token)
    }
}
