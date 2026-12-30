package com.nclex.passkey

import com.fasterxml.jackson.databind.JsonNode
import com.nclex.audit.AuditLogger
import com.nclex.config.RateLimitService
import com.nclex.config.extractUserId
import com.nclex.config.resolveClientIp
import com.nclex.email.AccountEmails
import com.nclex.exception.RateLimitException
import jakarta.servlet.http.HttpServletRequest
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*
import java.util.UUID

data class PasskeyOptionsRequest(val currentPassword: String, val label: String? = null)

// Nullable, so a missing value is refused by the service rather than failing to bind.
data class RegisterPasskeyRequest(
    val ceremonyId: String? = null,
    val credential: JsonNode? = null,
    val label: String? = null
)

data class RenamePasskeyRequest(val label: String? = null)

/** The signed-in student's own passkeys. */
@RestController
@RequestMapping("/api/account/passkeys")
class PasskeyController(
    private val passkeyService: PasskeyService,
    private val rateLimitService: RateLimitService,
    private val auditLogger: AuditLogger,
    private val accountEmails: AccountEmails
) {

    @GetMapping
    fun list(httpRequest: HttpServletRequest): ResponseEntity<List<OwnPasskeyDto>> =
        ResponseEntity.ok(passkeyService.list(extractUserId(httpRequest)))

    @PostMapping("/options")
    fun options(
        @RequestBody request: PasskeyOptionsRequest,
        httpRequest: HttpServletRequest
    ): ResponseEntity<CeremonyOptions> {
        val userId = extractUserId(httpRequest)
        if (!rateLimitService.tryConsumePasswordCheck(userId.toString())) {
            throw RateLimitException("Too many password attempts. Try again later.")
        }
        return ResponseEntity.ok(passkeyService.startRegistration(userId, request.currentPassword, request.label))
    }

    @PostMapping
    fun register(
        @RequestBody request: RegisterPasskeyRequest,
        httpRequest: HttpServletRequest
    ): ResponseEntity<OwnPasskeyDto> {
        val userId = extractUserId(httpRequest)
        val (passkey, email) = passkeyService.finishRegistration(userId, request.ceremonyId, request.credential, request.label)
        auditLogger.log("AUTH_PASSKEY_ADDED", userId, ipAddress = resolveClientIp(httpRequest))
        accountEmails.sendPasskeyAdded(userId, email)
        return ResponseEntity.ok(passkey)
    }

    @PatchMapping("/{passkeyId}")
    fun rename(
        @PathVariable passkeyId: UUID,
        @RequestBody request: RenamePasskeyRequest,
        httpRequest: HttpServletRequest
    ): ResponseEntity<OwnPasskeyDto> =
        ResponseEntity.ok(passkeyService.rename(extractUserId(httpRequest), passkeyId, request.label))

    @DeleteMapping("/{passkeyId}")
    fun remove(@PathVariable passkeyId: UUID, httpRequest: HttpServletRequest): ResponseEntity<Void> {
        val userId = extractUserId(httpRequest)
        passkeyService.remove(userId, passkeyId)
        auditLogger.log("AUTH_PASSKEY_REMOVED", userId, ipAddress = resolveClientIp(httpRequest))
        return ResponseEntity.noContent().build()
    }
}
