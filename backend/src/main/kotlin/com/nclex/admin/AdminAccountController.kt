package com.nclex.admin

import com.nclex.audit.AuditLogger
import com.nclex.config.parseZone
import com.nclex.email.AccountEmails
import com.nclex.exception.ValidationException
import com.nclex.twofactor.OWN_TWO_FACTOR_RESET
import org.springframework.http.CacheControl
import org.springframework.http.ResponseEntity
import org.springframework.security.access.prepost.PreAuthorize
import org.springframework.web.bind.annotation.*
import java.security.Principal
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

data class ViewAsResponse(val token: String, val expiresAt: Instant, val user: Map<String, Any?>)

@RestController
@RequestMapping("/api/admin/users/{userId}")
@PreAuthorize("hasRole('ADMIN')")
class AdminAccountController(
    private val adminAccountService: AdminAccountService,
    private val auditLogger: AuditLogger,
    private val accountEmails: AccountEmails
) {

    /** The body holds only what the admin changed; a map tells an absent date from a null one, which clears it. */
    @PatchMapping
    fun editUser(
        @PathVariable userId: UUID,
        @RequestBody body: Map<String, Any?>,
        principal: Principal
    ): ResponseEntity<AdminUserDto> {
        val email = if ("email" in body) {
            body["email"] as? String ?: throw ValidationException("email must be text")
        } else null
        val examDate = if ("examDate" in body) ExamDateChange(body["examDate"]?.let(::date)) else null
        val edit = adminAccountService.editUser(userId, email, examDate)
        if (edit.fieldsChanged.isNotEmpty()) {
            // Names only: addresses are not logged.
            auditLogger.log(
                eventType = "ADMIN_USER_EDIT",
                userId = userId,
                actorId = UUID.fromString(principal.name),
                metadata = mapOf("fieldsChanged" to edit.fieldsChanged)
            )
        }
        // Here, after the change has committed.
        edit.oldEmail?.let { accountEmails.sendEmailChanged(userId, it) }
        return ResponseEntity.ok(edit.user)
    }

    private fun date(value: Any): LocalDate =
        (value as? String)
            ?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
            ?.takeIf { it.year in 1..9999 }
            ?: throw ValidationException("examDate must be a date like 2026-01-31, or null")

    @PostMapping("/approve")
    fun approve(@PathVariable userId: UUID, principal: Principal): ResponseEntity<AdminUserDto> {
        val user = adminAccountService.approve(userId)
        auditLogger.log(eventType = "ADMIN_APPROVE_USER", userId = userId, actorId = UUID.fromString(principal.name))
        return ResponseEntity.ok(user)
    }

    @PostMapping("/decline")
    fun decline(@PathVariable userId: UUID, principal: Principal): ResponseEntity<Map<String, String>> {
        adminAccountService.decline(userId)
        // The user row is gone, so the id can only go in the metadata.
        auditLogger.log(
            eventType = "ADMIN_DECLINE_USER",
            actorId = UUID.fromString(principal.name),
            metadata = mapOf("targetUserId" to userId.toString())
        )
        return ResponseEntity.ok(mapOf("status" to "declined"))
    }

    @PostMapping("/temporary-password")
    fun setTemporaryPassword(
        @PathVariable userId: UUID,
        principal: Principal
    ): ResponseEntity<Map<String, String>> {
        val adminId = UUID.fromString(principal.name)
        if (userId == adminId) {
            throw ValidationException("Change your own password in Settings")
        }
        val password = adminAccountService.setTemporaryPassword(userId)
        auditLogger.log(eventType = "ADMIN_PASSWORD_RESET", userId = userId, actorId = adminId)
        return ResponseEntity.ok()
            .cacheControl(CacheControl.noStore())
            .body(mapOf("temporaryPassword" to password))
    }

    @PostMapping("/two-factor/reset")
    fun resetTwoFactor(@PathVariable userId: UUID, principal: Principal): ResponseEntity<AdminUserDto> {
        val adminId = UUID.fromString(principal.name)
        // It would leave the admin with only a password to protect everyone's accounts.
        if (userId == adminId) {
            throw ValidationException(OWN_TWO_FACTOR_RESET)
        }
        val user = adminAccountService.resetTwoFactor(userId)
        auditLogger.log(eventType = "ADMIN_TWO_FACTOR_RESET", userId = userId, actorId = adminId)
        return ResponseEntity.ok(user)
    }

    @GetMapping("/stats")
    fun getUserStats(
        @PathVariable userId: UUID,
        @RequestParam(defaultValue = "UTC") timeZone: String
    ): ResponseEntity<AdminUserStats> =
        ResponseEntity.ok(adminAccountService.getUserStats(userId, parseZone(timeZone)))

    @PostMapping("/view-as")
    fun viewAs(@PathVariable userId: UUID, principal: Principal): ResponseEntity<ViewAsResponse> {
        val (token, student) = adminAccountService.startViewAs(userId, UUID.fromString(principal.name))
        // As /api/auth/me would answer for the student.
        val user = mapOf(
            "authenticated" to true,
            "userId" to student.id.toString(),
            "email" to student.email,
            "role" to student.role.name,
            "displayName" to student.displayName,
            "questionMode" to student.questionMode.name
        )
        return ResponseEntity.ok()
            .cacheControl(CacheControl.noStore())
            .body(ViewAsResponse(token.token, token.expiresAt, user))
    }
}
