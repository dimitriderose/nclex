package com.nclex.scheduled

import com.nclex.audit.AuditLogger
import com.nclex.email.AccountEmails
import com.nclex.repository.UserRepository
import org.slf4j.LoggerFactory
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component
import java.time.Instant
import java.util.UUID

@Component
class AccountDeletionJob(
    private val userRepository: UserRepository,
    private val accountPurger: AccountPurger,
    private val auditLogger: AuditLogger,
    private val accountEmails: AccountEmails
) {
    private val logger = LoggerFactory.getLogger(javaClass)

    @Scheduled(cron = "\${nclex.account-deletion.cron:0 0 3 * * *}")
    fun processScheduledDeletions() {
        val now = Instant.now()
        val due = userRepository.findIdsDueForDeletion(now)
        if (due.isEmpty()) return
        logger.info("event=DELETION_JOB_START dueCount={}", due.size)

        var deleted = 0
        val failed = mutableListOf<UUID>()
        for (userId in due) {
            runCatching { accountPurger.purge(userId, now) }
                .onSuccess { if (it) deleted++ }
                .onFailure {
                    failed.add(userId)
                    logger.error("Failed to delete account {}", userId, it)
                }
        }

        auditLogger.logSystemEvent(
            "DELETION_JOB_SUCCESS",
            mapOf("dueCount" to due.size, "deletedCount" to deleted, "failedCount" to failed.size)
        )
        if (failed.isNotEmpty()) {
            val failedIds = failed.map { it.toString() }
            logger.error("event=DELETION_JOB_FAILED failedUserIds={}", failedIds)
            auditLogger.logSystemEvent("DELETION_JOB_FAILED", mapOf("failedUserIds" to failedIds))
            accountEmails.sendDeletionFailureAlert(failed)
        }
    }
}
