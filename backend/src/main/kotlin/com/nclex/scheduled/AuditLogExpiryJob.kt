package com.nclex.scheduled

import com.nclex.audit.AuditLogger
import com.nclex.repository.AuditLogRepository
import org.springframework.beans.factory.annotation.Value
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component
import java.time.Instant
import java.time.temporal.ChronoUnit

/** Audit rows hold IP addresses, so none is kept longer than the retention period. */
@Component
class AuditLogExpiryJob(
    private val auditLogRepository: AuditLogRepository,
    private val auditLogger: AuditLogger,
    @Value("\${nclex.audit-log.retention-days:90}") private val retentionDays: Long
) {
    init {
        // The dashboard's month figures count audit rows, and a mistyped 0 would delete the whole log.
        require(retentionDays >= 30) { "nclex.audit-log.retention-days must be at least 30, not $retentionDays" }
    }

    @Scheduled(cron = "\${nclex.audit-log.cron:0 30 3 * * *}")
    fun deleteExpiredRows() {
        val deleted = auditLogRepository.deleteCreatedBefore(Instant.now().minus(retentionDays, ChronoUnit.DAYS))
        if (deleted > 0) {
            auditLogger.logSystemEvent(
                "AUDIT_LOG_EXPIRED",
                mapOf("deletedCount" to deleted, "retentionDays" to retentionDays)
            )
        }
    }
}
