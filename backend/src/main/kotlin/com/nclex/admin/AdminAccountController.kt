package com.nclex.admin

import com.nclex.audit.AuditLogger
import com.nclex.config.parseZone
import com.nclex.email.AccountEmails
import com.nclex.exception.ValidationException
import org.springframework.http.CacheControl
import org.springframework.http.ResponseEntity
import org.springframework.security.access.prepost.PreAuthorize
import org.springframework.web.bind.annotation.*
import java.security.Principal
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

// Both are always sent; a null date clears it.
data class AdminUserEditRequest(val email: String? = null, val examDate: LocalDate? = null)

data class ViewAsResponse(val token: String, val expiresAt: Instant, val user: Map<String, Any?>)

@RestController
@RequestMapping("/api/admin/users/{userId}")
@PreAuthorize("hasRole('ADMIN')")
class AdminAccountController(
    private val adminAccountService: AdminAccountService,
    private val auditLogger: AuditLogger,
    private val accountEmails: AccountEmails
) {

    @PutMapping
    fun editUser(
        @PathVariable userId: UUID,
        @RequestBody body: AdminUserEditRequest,
        principal: Principal
    ): ResponseEntity<AdminUserDto> {
        val edit = adminAccountService.editUser(userId, body.email.orEmpty(), body.examDate)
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
