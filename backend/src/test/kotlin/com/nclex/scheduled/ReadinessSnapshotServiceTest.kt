package com.nclex.scheduled

import com.nclex.audit.AuditLogger
import com.nclex.model.AuditLog
import com.nclex.model.ReadinessSnapshot
import com.nclex.model.UserStats
import com.nclex.repository.ReadinessSnapshotRepository
import com.nclex.repository.UserStatsRepository
import com.nclex.stats.ReadinessScoreService
import com.nclex.stats.ReadinessUpdater
import io.mockk.*
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Nested
import org.junit.jupiter.api.Test
import org.springframework.transaction.PlatformTransactionManager
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

class ReadinessSnapshotServiceTest {

    private val userStatsRepository: UserStatsRepository = mockk()
    private val readinessSnapshotRepository: ReadinessSnapshotRepository = mockk()
    private val auditLogger: AuditLogger = mockk()

    private val readinessUpdater: ReadinessUpdater = mockk()

    private lateinit var service: ReadinessSnapshotService

    @BeforeEach
    fun setUp() {
        every { auditLogger.log(any(), any(), any(), any(), any()) } returns AuditLog(eventType = "test")
        service = ReadinessSnapshotService(
            userStatsRepository,
            readinessSnapshotRepository,
            auditLogger,
            readinessUpdater,
            mockk<PlatformTransactionManager>(relaxed = true)
        )
        // Stands in for the real calculation: the score each test sets on the stats.
        every { readinessUpdater.refresh(any()) } answers {
            val stats = firstArg<UserStats>()
            ReadinessScoreService.ReadinessResult(
                score = stats.readinessScore,
                band = ReadinessScoreService().classifyBand(stats.readinessScore),
                topicBreakdown = emptyMap(),
                ncjmmBreakdown = emptyMap(),
                volumeScore = 0.0,
                recencyScore = 0.0,
                questionsAnswered = stats.history.size,
                recommendation = ""
            )
        }
    }

    private fun createStats(
        readinessScore: Double = 75.0,
        userId: UUID = UUID.randomUUID()
    ) = UserStats(
        userId = userId,
        topicScores = mapOf("topic" to mapOf("correct" to 8, "total" to 10)),
        history = listOf(mapOf("q" to 1)),
        ncjmmScores = mapOf("step" to mapOf("correct" to 7, "total" to 10)),
        readinessScore = readinessScore,
        lastActiveAt = Instant.now()
    )

    private fun givenActive(vararg active: UserStats) {
        every { userStatsRepository.findActiveUserIdsSince(any()) } returns active.map { it.userId }
        active.forEach { every { userStatsRepository.findByUserIdForUpdate(it.userId) } returns it }
    }

    // ── generateDailySnapshots ──────────────────────────────────────

    @Nested
    inner class GenerateDailySnapshots {

        @Test
        fun `creates snapshots for active users`() {
            val stats = createStats(readinessScore = 80.0)
            givenActive(stats)
            every { readinessSnapshotRepository.findByUserIdAndSnapshotDate(stats.userId, any()) } returns null

            val snapshotSlot = slot<ReadinessSnapshot>()
            every { readinessSnapshotRepository.save(capture(snapshotSlot)) } answers { snapshotSlot.captured }

            service.generateDailySnapshots()

            verify { readinessSnapshotRepository.save(any()) }
            assertThat(snapshotSlot.captured.userId).isEqualTo(stats.userId)
            assertThat(snapshotSlot.captured.readinessScore).isEqualTo(80.0)
            assertThat(snapshotSlot.captured.readinessBand).isEqualTo("High")
            assertThat(snapshotSlot.captured.questionsAnswered).isEqualTo(1)
            verify { auditLogger.log(eq("DAILY_SNAPSHOT_COMPLETE"), any(), any(), any(), any()) }
        }

        @Test
        fun `a locked score makes no snapshot and counts as skipped`() {
            val stats = createStats(readinessScore = 0.0)
            givenActive(stats)
            every { readinessSnapshotRepository.findByUserIdAndSnapshotDate(stats.userId, any()) } returns null
            every { readinessUpdater.refresh(stats) } returns ReadinessScoreService().calculateReadiness(stats)

            service.generateDailySnapshots()

            verify(exactly = 0) { readinessSnapshotRepository.save(any()) }
            verify {
                auditLogger.log(
                    eq("DAILY_SNAPSHOT_COMPLETE"), any(), any(), any(),
                    match { it["created"] == 0 && it["skipped"] == 1 && it["failed"] == 0 }
                )
            }
        }

        @Test
        fun `skips existing snapshots for today`() {
            val stats = createStats()
            val existingSnapshot = ReadinessSnapshot(
                userId = stats.userId,
                snapshotDate = LocalDate.now(),
                readinessScore = 70.0,
                readinessBand = "Borderline"
            )

            givenActive(stats)
            every {
                readinessSnapshotRepository.findByUserIdAndSnapshotDate(stats.userId, any())
            } returns existingSnapshot

            service.generateDailySnapshots()

            verify(exactly = 0) { readinessSnapshotRepository.save(any()) }
        }

        @Test
        fun `handles failures for individual users`() {
            val stats1 = createStats(userId = UUID.randomUUID())
            val stats2 = createStats(userId = UUID.randomUUID())

            givenActive(stats1, stats2)
            every { readinessSnapshotRepository.findByUserIdAndSnapshotDate(stats1.userId, any()) } returns null
            every { readinessSnapshotRepository.findByUserIdAndSnapshotDate(stats2.userId, any()) } returns null
            every { readinessSnapshotRepository.save(match { it.userId == stats1.userId }) } throws RuntimeException("DB error")
            every { readinessSnapshotRepository.save(match { it.userId == stats2.userId }) } answers { firstArg() }

            service.generateDailySnapshots()

            // stats2 should still be saved despite stats1 failure
            verify(exactly = 1) { readinessSnapshotRepository.save(match { it.userId == stats2.userId }) }
        }

        @Test
        fun `an account deleted during the job is skipped and the others still get snapshots`() {
            val deleted = createStats()
            val stats = createStats()
            givenActive(deleted, stats)
            every { userStatsRepository.findByUserIdForUpdate(deleted.userId) } returns null
            every { readinessSnapshotRepository.findByUserIdAndSnapshotDate(stats.userId, any()) } returns null
            every { readinessSnapshotRepository.save(any()) } answers { firstArg() }

            service.generateDailySnapshots()

            verify(exactly = 1) { readinessSnapshotRepository.save(any()) }
            verify {
                auditLogger.log(
                    eq("DAILY_SNAPSHOT_COMPLETE"), any(), any(), any(),
                    match { it["created"] == 1 && it["skipped"] == 1 && it["failed"] == 0 && it["activeUsers"] == 2 }
                )
            }
        }

        @Test
        fun `no active users completes without errors`() {
            givenActive()

            service.generateDailySnapshots()

            verify(exactly = 0) { readinessSnapshotRepository.save(any()) }
            verify { auditLogger.log(eq("DAILY_SNAPSHOT_COMPLETE"), any(), any(), any(), any()) }
        }

        @Test
        fun `band classification Very High for score gte 90`() {
            val stats = createStats(readinessScore = 95.0)
            givenActive(stats)
            every { readinessSnapshotRepository.findByUserIdAndSnapshotDate(any(), any()) } returns null

            val snapshotSlot = slot<ReadinessSnapshot>()
            every { readinessSnapshotRepository.save(capture(snapshotSlot)) } answers { snapshotSlot.captured }

            service.generateDailySnapshots()
            assertThat(snapshotSlot.captured.readinessBand).isEqualTo("Very High")
        }

        @Test
        fun `band classification Borderline for score gte 60 lt 75`() {
            val stats = createStats(readinessScore = 65.0)
            givenActive(stats)
            every { readinessSnapshotRepository.findByUserIdAndSnapshotDate(any(), any()) } returns null

            val snapshotSlot = slot<ReadinessSnapshot>()
            every { readinessSnapshotRepository.save(capture(snapshotSlot)) } answers { snapshotSlot.captured }

            service.generateDailySnapshots()
            assertThat(snapshotSlot.captured.readinessBand).isEqualTo("Borderline")
        }

        @Test
        fun `band classification Low for score lt 60`() {
            val stats = createStats(readinessScore = 45.0)
            givenActive(stats)
            every { readinessSnapshotRepository.findByUserIdAndSnapshotDate(any(), any()) } returns null

            val snapshotSlot = slot<ReadinessSnapshot>()
            every { readinessSnapshotRepository.save(capture(snapshotSlot)) } answers { snapshotSlot.captured }

            service.generateDailySnapshots()
            assertThat(snapshotSlot.captured.readinessBand).isEqualTo("Low")
        }
    }
}
