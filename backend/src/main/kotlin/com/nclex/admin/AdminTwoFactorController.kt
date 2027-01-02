package com.nclex.admin

import com.nclex.audit.AuditLogger
import com.nclex.config.resolveClientIp
import com.nclex.exception.ValidationException
import com.nclex.twofactor.SecondStepProof
import com.nclex.twofactor.TwoFactorSwitch
import jakarta.servlet.http.HttpServletRequest
import org.springframework.http.ResponseEntity
import org.springframework.security.access.prepost.PreAuthorize
import org.springframework.web.bind.annotation.*
import java.security.Principal
import java.util.UUID

// Nullable, so that a missing value is refused rather than read as false.
data class TwoFactorSwitchRequest(val required: Boolean? = null, val confirm: SecondStepProof? = null)

data class TwoFactorSwitchDto(val required: Boolean)

/** Whether everyone must use two-factor sign-in. */
@RestController
@RequestMapping("/api/admin/two-factor")
@PreAuthorize("hasRole('ADMIN')")
class AdminTwoFactorController(
    private val twoFactorSwitch: TwoFactorSwitch,
    private val auditLogger: AuditLogger
) {

    @GetMapping
    fun get(): ResponseEntity<TwoFactorSwitchDto> =
        ResponseEntity.ok(TwoFactorSwitchDto(twoFactorSwitch.required))

    @PutMapping
    fun choose(
        @RequestBody request: TwoFactorSwitchRequest,
        principal: Principal,
        httpRequest: HttpServletRequest
    ): ResponseEntity<TwoFactorSwitchDto> {
        val required = request.required ?: throw ValidationException("required must be true or false")
        val adminId = UUID.fromString(principal.name)
        if (twoFactorSwitch.choose(adminId, required, request.confirm, resolveClientIp(httpRequest))) {
            val event = if (required) "ADMIN_TWO_FACTOR_REQUIRED" else "ADMIN_TWO_FACTOR_OPTIONAL"
            auditLogger.log(eventType = event, actorId = adminId)
        }
        return ResponseEntity.ok(TwoFactorSwitchDto(required))
    }
}
