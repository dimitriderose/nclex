package com.nclex.twofactor

import com.nclex.audit.AuditLogger
import com.nclex.auth.SessionStarter
import com.nclex.config.RateLimitService
import com.nclex.config.extractUserId
import com.nclex.config.resolveClientIp
import com.nclex.email.AccountEmails
import com.nclex.exception.RateLimitException
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.http.CacheControl
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*
import java.util.UUID

data class StartAppRequest(val currentPassword: String)

// Nullable, so a missing value is refused like a wrong one.
data class ConfirmAppRequest(val setupId: String? = null, val code: String? = null)

// Nullable, so a missing value is refused like a wrong one.
data class RecoveryCodesRequest(val currentPassword: String? = null)

data class CompleteSetupRequest(val recoveryCode: String? = null)

data class RecoveryCodesResponse(val codes: List<String>)

@RestController
@RequestMapping("/api/account/two-factor")
class TwoFactorController(
    private val twoFactorService: TwoFactorService,
    private val rateLimitService: RateLimitService,
    private val auditLogger: AuditLogger,
    private val sessions: SessionStarter,
    private val accountEmails: AccountEmails
) {

    @GetMapping
    fun status(httpRequest: HttpServletRequest): ResponseEntity<TwoFactorStatus> =
        ResponseEntity.ok(twoFactorService.status(extractUserId(httpRequest)))

    @PostMapping("/app")
    fun startApp(
        @RequestBody request: StartAppRequest,
        httpRequest: HttpServletRequest
    ): ResponseEntity<AppSetupDetails> {
        val userId = extractUserId(httpRequest)
        limitPasswordChecks(userId)
        return secret(twoFactorService.startApp(userId, request.currentPassword))
    }

    @PostMapping("/app/confirm")
    fun confirmApp(
        @RequestBody request: ConfirmAppRequest,
        httpRequest: HttpServletRequest
    ): ResponseEntity<TwoFactorStatus> {
        val userId = extractUserId(httpRequest)
        val (status, email) = twoFactorService.confirmApp(userId, request.setupId, request.code)
        auditLogger.log("AUTH_AUTHENTICATOR_SET_UP", userId, ipAddress = resolveClientIp(httpRequest))
        // During setup, the notice sent when it finishes covers this.
        if (status.setUp) accountEmails.sendAuthenticatorChanged(userId, email)
        return ResponseEntity.ok(status)
    }

    @PostMapping("/recovery-codes")
    fun recoveryCodes(
        @RequestBody request: RecoveryCodesRequest,
        httpRequest: HttpServletRequest
    ): ResponseEntity<RecoveryCodesResponse> {
        val userId = extractUserId(httpRequest)
        limitPasswordChecks(userId)
        val made = twoFactorService.newRecoveryCodes(userId, request.currentPassword.orEmpty())
        auditLogger.log("AUTH_RECOVERY_CODES_CREATED", userId, ipAddress = resolveClientIp(httpRequest))
        if (made.afterSetup) accountEmails.sendRecoveryCodesReplaced(userId, made.email)
        return secret(RecoveryCodesResponse(made.codes))
    }

    @PostMapping("/turn-off")
    fun turnOff(
        @RequestBody request: SecondStepProof,
        httpRequest: HttpServletRequest
    ): ResponseEntity<TwoFactorStatus> {
        val userId = extractUserId(httpRequest)
        val clientIp = resolveClientIp(httpRequest)
        val (status, email) = twoFactorService.turnOff(userId, request, clientIp)
        auditLogger.log("AUTH_TWO_FACTOR_TURNED_OFF", userId, ipAddress = clientIp)
        accountEmails.sendTwoFactorTurnedOff(userId, email)
        return ResponseEntity.ok(status)
    }

    @PostMapping("/complete")
    fun complete(
        // Not needed once setup is finished.
        @RequestBody(required = false) request: CompleteSetupRequest?,
        httpRequest: HttpServletRequest,
        response: HttpServletResponse
    ): ResponseEntity<TwoFactorStatus> {
        val setup = twoFactorService.complete(extractUserId(httpRequest), request?.recoveryCode)
        // Only when setup finishes now: a repeat must not turn a short-lived token into a new session.
        if (setup.changed) {
            auditLogger.log("AUTH_TWO_FACTOR_SET_UP", setup.user.id, ipAddress = resolveClientIp(httpRequest))
            sessions.start(setup.user, httpRequest, response)
            accountEmails.sendTwoFactorSetUp(setup.user.id, setup.user.email)
        }
        return ResponseEntity.ok(setup.status)
    }

    private fun limitPasswordChecks(userId: UUID) {
        if (!rateLimitService.tryConsumePasswordCheck(userId.toString())) {
            throw RateLimitException("Too many password attempts. Try again later.")
        }
    }

    private fun <T> secret(body: T): ResponseEntity<T> =
        ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body)
}
