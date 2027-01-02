package com.nclex.admin

import com.fasterxml.jackson.annotation.JsonUnwrapped
import com.nclex.audit.AuditLogger
import com.nclex.exception.ValidationException
import com.nclex.model.AuditLog
import com.nclex.model.QuestionReport
import com.nclex.model.ReportStatus
import com.nclex.passkey.PasskeyDto
import com.nclex.passkey.PasskeyService
import com.nclex.question.CalculationDTO
import com.nclex.question.QuestionOptionDTO
import jakarta.validation.Valid
import jakarta.validation.constraints.NotBlank
import jakarta.validation.constraints.Size
import org.springframework.http.HttpHeaders
import org.springframework.http.MediaType
import org.springframework.http.ResponseEntity
import org.springframework.security.access.prepost.PreAuthorize
import org.springframework.web.bind.annotation.*
import java.security.Principal
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

@RestController
@RequestMapping("/api/admin")
@PreAuthorize("hasRole('ADMIN')")
class AdminController(
    private val adminService: AdminService,
    private val auditLogger: AuditLogger,
    private val reportedQuestionService: ReportedQuestionService,
    private val passkeyService: PasskeyService,
    private val kpiService: KpiService
) {

    // ── User Management ──────────────────────────────────────────────

    @GetMapping("/users")
    fun listUsers(
        @RequestParam(required = false) @Size(max = 100, message = "Search must be at most 100 characters") search: String?,
        @RequestParam(defaultValue = "0") page: Int,
        @RequestParam(defaultValue = "25") size: Int,
        @RequestParam(required = false) role: String? = null,
        @RequestParam(required = false) createdFrom: String? = null,
        @RequestParam(required = false) createdTo: String? = null,
        @RequestParam(required = false) readiness: String? = null
    ): ResponseEntity<Map<String, Any>> {
        val filters = UserFilters.parse(role, createdFrom, createdTo, readiness)
        val result = adminService.listUsers(search, page, size, filters)
        return ResponseEntity.ok(result)
    }

    @GetMapping("/users/{userId}")
    fun getUser(@PathVariable userId: UUID): ResponseEntity<AdminUserDto> {
        val user = adminService.getUserDetail(userId)
        return ResponseEntity.ok(user)
    }

    @PatchMapping("/users/{userId}/role")
    fun updateUserRole(
        @PathVariable userId: UUID,
        @Valid @RequestBody body: RoleUpdateRequest,
        principal: Principal
    ): ResponseEntity<AdminUserDto> {
        // So that there is always an admin left to undo it.
        if (userId == UUID.fromString(principal.name)) {
            throw ValidationException("You cannot change your own role")
        }
        val updated = adminService.updateRole(userId, body.role)
        auditLogger.log(
            eventType = "ADMIN_ROLE_CHANGE",
            userId = userId,
            actorId = UUID.fromString(principal.name),
            metadata = mapOf("newRole" to body.role)
        )
        return ResponseEntity.ok(updated)
    }

    @PostMapping("/users/{userId}/soft-delete")
    fun softDeleteUser(
        @PathVariable userId: UUID,
        principal: Principal
    ): ResponseEntity<Map<String, String>> {
        if (userId == UUID.fromString(principal.name)) {
            throw ValidationException("You cannot deactivate your own account")
        }
        adminService.softDeleteUser(userId)
        auditLogger.log(
            eventType = "ADMIN_SOFT_DELETE",
            userId = userId,
            actorId = UUID.fromString(principal.name)
        )
        return ResponseEntity.ok(mapOf("status" to "soft_deleted"))
    }

    @PostMapping("/users/{userId}/reactivate")
    fun reactivateUser(
        @PathVariable userId: UUID,
        principal: Principal
    ): ResponseEntity<Map<String, String>> {
        adminService.reactivateUser(userId)
        auditLogger.log(
            eventType = "ADMIN_REACTIVATE",
            userId = userId,
            actorId = UUID.fromString(principal.name)
        )
        return ResponseEntity.ok(mapOf("status" to "reactivated"))
    }

    @DeleteMapping("/users/{userId}")
    fun hardDeleteUser(
        @PathVariable userId: UUID,
        @RequestParam confirm: Boolean,
        principal: Principal
    ): ResponseEntity<Map<String, String>> {
        if (!confirm) {
            return ResponseEntity.badRequest().body(mapOf("error" to "Must confirm=true to hard delete"))
        }
        if (userId == UUID.fromString(principal.name)) {
            throw ValidationException("You cannot delete your own account")
        }
        adminService.hardDeleteUser(userId)
        // The user row is gone, so the id can only go in the metadata.
        auditLogger.log(
            eventType = "ADMIN_HARD_DELETE",
            actorId = UUID.fromString(principal.name),
            metadata = mapOf("targetUserId" to userId.toString())
        )
        return ResponseEntity.ok(mapOf("status" to "deleted"))
    }

    @GetMapping("/users/{userId}/passkeys")
    fun listPasskeys(@PathVariable userId: UUID): ResponseEntity<List<PasskeyDto>> =
        ResponseEntity.ok(passkeyService.listOf(userId))

    @DeleteMapping("/users/{userId}/passkeys")
    fun revokePasskeys(
        @PathVariable userId: UUID,
        principal: Principal
    ): ResponseEntity<Map<String, Int>> {
        val (count, twoFactorReset) = passkeyService.revokeAll(userId, UUID.fromString(principal.name))
        if (twoFactorReset) {
            auditLogger.log("ADMIN_TWO_FACTOR_RESET", userId = userId, actorId = UUID.fromString(principal.name))
        }
        auditLogger.log(
            eventType = "ADMIN_PASSKEY_REVOKE",
            userId = userId,
            actorId = UUID.fromString(principal.name),
            metadata = mapOf("credentialCount" to count)
        )
        return ResponseEntity.ok(mapOf("credentialCount" to count))
    }

    // ── Audit Log ────────────────────────────────────────────────────

    @GetMapping("/audit-log")
    fun getAuditLog(
        @RequestParam(required = false) eventType: String?,
        @RequestParam(required = false) userId: UUID?,
        @RequestParam(required = false) from: Instant?,
        @RequestParam(required = false) to: Instant?,
        @RequestParam(defaultValue = "0") page: Int,
        @RequestParam(defaultValue = "50") size: Int,
        @RequestParam(required = false) email: String? = null
    ): ResponseEntity<Map<String, Any>> {
        val result = adminService.getAuditLog(eventType, userId, from, to, page, size, email)
        return ResponseEntity.ok(result)
    }

    @GetMapping("/audit-log/export")
    fun exportAuditLog(
        @RequestParam(required = false) eventType: String?,
        @RequestParam(required = false) userId: UUID?,
        @RequestParam(required = false) from: Instant?,
        @RequestParam(required = false) to: Instant?,
        @RequestParam(required = false) email: String? = null
    ): ResponseEntity<ByteArray> {
        val csv = adminService.exportAuditLogCsv(eventType, userId, from, to, email)
        return ResponseEntity.ok()
            .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=audit_log.csv")
            .contentType(MediaType.parseMediaType("text/csv"))
            .body(csv.toByteArray())
    }

    // ── Question Reports ─────────────────────────────────────────────

    @GetMapping("/reports")
    fun getReports(
        @RequestParam(defaultValue = "PENDING") status: String,
        @RequestParam(defaultValue = "0") page: Int,
        @RequestParam(defaultValue = "25") size: Int,
        @RequestParam(required = false) reason: String? = null,
        @RequestParam(required = false) topic: String? = null,
        @RequestParam(required = false) from: String? = null,
        @RequestParam(required = false) to: String? = null
    ): ResponseEntity<Map<String, Any>> {
        val result = adminService.getReports(status, page, size, ReportFilters.parse(reason, topic, from, to))
        return ResponseEntity.ok(result)
    }

    @PatchMapping("/reports/{reportId}")
    fun updateReport(
        @PathVariable reportId: UUID,
        @Valid @RequestBody body: ReportUpdateRequest,
        principal: Principal
    ): ResponseEntity<Map<String, Any>> {
        val updated = adminService.updateReport(reportId, body.status, body.reviewNotes)
        auditLogger.log(
            eventType = "ADMIN_REPORT_REVIEW",
            actorId = UUID.fromString(principal.name),
            metadata = mapOf("reportId" to reportId.toString(), "status" to body.status)
        )
        return ResponseEntity.ok(updated)
    }

    @PostMapping("/reports/{reportId}/pull")
    fun pullQuestion(
        @PathVariable reportId: UUID,
        @Valid @RequestBody(required = false) body: PullQuestionRequest?,
        principal: Principal
    ): ResponseEntity<AdminReportDto> =
        audited("ADMIN_QUESTION_PULLED", reportedQuestionService.pull(reportId, body?.reviewNotes), principal)

    @PostMapping("/reports/{reportId}/restore")
    fun restoreQuestion(@PathVariable reportId: UUID, principal: Principal): ResponseEntity<AdminReportDto> =
        audited("ADMIN_QUESTION_RESTORED", reportedQuestionService.restore(reportId), principal)

    @PutMapping("/reports/{reportId}/question")
    fun correctQuestion(
        @PathVariable reportId: UUID,
        @Valid @RequestBody body: CorrectQuestionRequest,
        principal: Principal
    ): ResponseEntity<AdminReportDto> =
        audited("ADMIN_QUESTION_CORRECTED", reportedQuestionService.correct(reportId, body), principal)

    private fun audited(eventType: String, action: ReportAction, principal: Principal): ResponseEntity<AdminReportDto> {
        auditLogger.log(eventType = eventType, actorId = UUID.fromString(principal.name), metadata = action.audit)
        return ResponseEntity.ok(action.report)
    }

    // ── Content Cache ────────────────────────────────────────────────

    @GetMapping("/content-cache")
    fun getContentCacheStatus(): ResponseEntity<List<ContentCacheStatusDto>> {
        return ResponseEntity.ok(adminService.getContentCacheStatus())
    }

    @PostMapping("/content-cache/refresh")
    fun triggerCacheRefresh(
        @RequestParam(required = false) source: String?,
        principal: Principal
    ): ResponseEntity<Map<String, String>> {
        val status = adminService.triggerCacheRefresh(source)
        auditLogger.log(
            eventType = "ADMIN_CACHE_REFRESH",
            actorId = UUID.fromString(principal.name),
            metadata = mapOf("source" to (source ?: "all"))
        )
        return ResponseEntity.ok(mapOf("status" to status))
    }

    // ── KPIs ─────────────────────────────────────────────────────────

    @GetMapping("/kpis")
    fun getKpis(): ResponseEntity<KpiDto> {
        return ResponseEntity.ok(adminService.getKpis().copy(figures = kpiService.figures()))
    }
}

// ── DTOs ──────────────────────────────────────────────────────────────

data class AdminUserDto(
    val id: UUID,
    val email: String,
    val role: String,
    val createdAt: Instant,
    val updatedAt: Instant,
    val deletionRequestedAt: Instant?,
    val deactivated: Boolean,
    val lastActiveAt: Instant?,
    val questionsAnswered: Int,
    val readinessScore: Double?,
    val examDate: LocalDate? = null,
    val readinessBand: String? = null,
    val mustChangePassword: Boolean = false,
    val waitingForApproval: Boolean = false,
    val twoFactorSetUp: Boolean = false
)

data class RoleUpdateRequest(
    @field:NotBlank(message = "role is required")
    val role: String
)

data class ReportUpdateRequest(
    @field:NotBlank(message = "status is required")
    val status: String,
    @field:Size(max = 1000, message = "reviewNotes must be at most 1000 characters")
    val reviewNotes: String? = null
)

data class PullQuestionRequest(
    @field:Size(max = 1000, message = "reviewNotes must be at most 1000 characters")
    val reviewNotes: String? = null
)

// Nullable for the same reason as SubmitReportRequest: a missing value must be a 400, not a 500.
data class CorrectQuestionRequest(
    val stem: String?,
    val options: List<CorrectedOption?>?,
    val rationale: String?,
    val calculation: CorrectedCalculation? = null,
    @field:Size(max = 1000, message = "reviewNotes must be at most 1000 characters")
    val reviewNotes: String? = null,
    /** The target's correctedAt as the admin opened it. */
    val correctedAt: Instant? = null
)

data class CorrectedOption(val id: String?, val text: String?, val isCorrect: Boolean?)

data class CorrectedCalculation(
    val formula: String?,
    val correctAnswer: Double?,
    val unit: String?,
    val tolerance: Double?
)

enum class TargetKind { BANK, CASE, NONE }

/** What a report is about, as it stands now. */
data class ReportTargetDto(
    val kind: TargetKind,
    val inUse: Boolean,
    val pulled: Boolean,
    val question: TargetQuestionDto? = null,
    val changedSinceReport: Boolean = false
)

data class TargetQuestionDto(
    val type: String,
    val stem: String,
    val options: List<QuestionOptionDTO>,
    val rationale: String,
    val ncjmmStep: String?,
    val calculation: CalculationDTO?,
    val correctedAt: Instant? = null
)

data class AdminReportDto(
    val id: UUID,
    val userId: UUID?,
    val questionTopic: String,
    val questionData: Map<String, Any>,
    val reportReason: String,
    val userNotes: String?,
    val status: ReportStatus,
    val reviewNotes: String?,
    val reviewedAt: Instant?,
    val createdAt: Instant,
    val updatedAt: Instant,
    val matchingReports: Long,
    val target: ReportTargetDto,
    /** Null once the author's account is gone. */
    val reporter: String? = null
) {
    companion object {
        fun from(report: QuestionReport, matchingReports: Long, target: ReportTargetDto, reporter: String? = null) = AdminReportDto(
            id = report.id,
            userId = report.userId,
            questionTopic = report.questionTopic,
            questionData = report.questionData,
            reportReason = report.reportReason,
            userNotes = report.userNotes,
            status = report.status,
            reviewNotes = report.reviewNotes,
            reviewedAt = report.reviewedAt,
            createdAt = report.createdAt,
            updatedAt = report.updatedAt,
            matchingReports = matchingReports,
            target = target,
            reporter = reporter
        )
    }
}

data class ContentCacheStatusDto(
    val source: String,
    val entryCount: Long,
    val expiredCount: Long,
    val lastIndexedAt: Instant?,
    val oldestEntry: Instant?,
    val newestEntry: Instant?
)

data class KpiDto(
    val totalUsers: Long,
    val activeUsersToday: Long,
    val questionsAnsweredToday: Long,
    val claudeApiCallsToday: Long,
    val errorCountToday: Long,
    val rateLimitHitsToday: Long,
    val signupsThisWeek: Long,
    val avgReadinessScore: Double,
    val clientErrorsToday: Long,
    val authFailuresToday: Long,
    val externalServiceErrorsToday: Long,
    @get:JsonUnwrapped
    val figures: KpiFigures? = null
)

data class AuditLogDto(
    val id: UUID,
    val eventType: String,
    val userId: UUID?,
    val actorId: UUID?,
    val metadata: Map<String, Any>,
    val ipAddress: String?,
    val createdAt: Instant,
    val userEmail: String?,
    val actorEmail: String?
) {
    companion object {
        fun from(log: AuditLog, emails: Map<UUID?, String>) = AuditLogDto(
            log.id, log.eventType, log.userId, log.actorId, log.metadata, log.ipAddress, log.createdAt,
            emails[log.userId], emails[log.actorId]
        )
    }
}
