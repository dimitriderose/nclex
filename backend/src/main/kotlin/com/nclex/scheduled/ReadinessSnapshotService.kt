package com.nclex.scheduled

import com.nclex.model.ReadinessSnapshot
import com.nclex.repository.ReadinessSnapshotRepository
import com.nclex.repository.UserStatsRepository
import com.nclex.audit.AuditLogger
import com.nclex.stats.ReadinessUpdater
import org.slf4j.LoggerFactory
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Service
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.support.TransactionTemplate
import java.time.Instant
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.util.UUID

@Service
class ReadinessSnapshotService(
    private val userStatsRepository: UserStatsRepository,
    private val readinessSnapshotRepository: ReadinessSnapshotRepository,
    private val auditLogger: AuditLogger,
    private val readinessUpdater: ReadinessUpdater,
    transactionManager: PlatformTransactionManager
) {
    private val logger = LoggerFactory.getLogger(javaClass)
    private val transaction = TransactionTemplate(transactionManager)

    /**
     * Daily batch job: create a ReadinessSnapshot for every user who was active
     * in the last 24 hours. Runs at 4 AM server time.
     */
    @Scheduled(cron = "\${nclex.snapshot.cron:0 0 4 * * *}")
    fun generateDailySnapshots() {
        logger.info("Starting daily readiness snapshot generation")
        val startTime = Instant.now()
        val today = LocalDate.now()
        val since = Instant.now().minus(24, ChronoUnit.HOURS)

        val activeUserIds = userStatsRepository.findActiveUserIdsSince(since)
        var created = 0
        var skipped = 0
        var failed = 0

        // A transaction each, so a row is locked only briefly and one failure undoes only itself.
        for (userId in activeUserIds) {
            runCatching {
                transaction.execute { createSnapshot(userId, today) } == true
            }.onSuccess { wasCreated ->
                if (wasCreated) created++ else skipped++
            }.onFailure { ex ->
                failed++
                logger.error("Failed to create snapshot for user {}: {}", userId, ex.message)
            }
        }

        val elapsed = java.time.Duration.between(startTime, Instant.now())
        logger.info(
            "Snapshot generation complete: {} created, {} skipped, {} failed ({}ms)",
            created, skipped, failed, elapsed.toMillis()
        )

        auditLogger.log(
            eventType = "DAILY_SNAPSHOT_COMPLETE",
            metadata = mapOf(
                "created" to created,
                "skipped" to skipped,
                "failed" to failed,
                "activeUsers" to activeUserIds.size,
                "elapsedMs" to elapsed.toMillis()
            )
        )
    }

    /** False if no snapshot was due: today's exists, the account is gone, or the score is still locked. */
    private fun createSnapshot(userId: UUID, today: LocalDate): Boolean {
        val stats = userStatsRepository.findByUserIdForUpdate(userId) ?: return false
        if (readinessSnapshotRepository.findByUserIdAndSnapshotDate(userId, today) != null) return false

        // Recency counts, so the score moves even on a day without answers.
        val readiness = readinessUpdater.refresh(stats)
        if (readiness.unlock != null) return false
        readinessSnapshotRepository.save(
            ReadinessSnapshot(
                userId = userId,
                snapshotDate = today,
                readinessScore = readiness.score,
                readinessBand = readiness.band,
                topicBreakdown = stats.topicScores,
                ncjmmBreakdown = stats.ncjmmScores,
                questionsAnswered = readiness.questionsAnswered
            )
        )
        return true
    }
}
