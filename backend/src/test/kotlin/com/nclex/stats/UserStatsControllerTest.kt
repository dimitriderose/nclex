package com.nclex.stats

import com.nclex.audit.AuditLogger
import com.nclex.exception.NotFoundException
import com.nclex.exception.UnauthorizedException
import com.nclex.model.AuditLog
import com.nclex.model.UserStats
import com.nclex.repository.UserStatsRepository
import io.mockk.*
import jakarta.servlet.http.HttpServletRequest
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Nested
import org.junit.jupiter.api.Test
import java.time.Instant
import java.util.UUID

class UserStatsControllerTest {

    private val userStatsRepository: UserStatsRepository = mockk()
    private val auditLogger: AuditLogger = mockk()
    private val httpRequest: HttpServletRequest = mockk()

    private val readinessUpdater: ReadinessUpdater = mockk(relaxed = true)

    private lateinit var controller: UserStatsController
    private val userId = UUID.randomUUID()

    @BeforeEach
    fun setUp() {
        every { auditLogger.log(any(), any(), any(), any(), any()) } returns AuditLog(eventType = "test")
        controller = UserStatsController(userStatsRepository, auditLogger, readinessUpdater)
    }

    private fun mockAuth() {
        every { httpRequest.getAttribute("userId") } returns userId
    }

    private fun createStats() = UserStats(
        userId = userId,
        topicScores = mapOf("Pharm" to mapOf("correct" to 5, "total" to 10)),
        history = listOf(mapOf<String, Any>("q" to 1)),
        streak = 3,
        readinessScore = 72.0,
        ncjmmScores = emptyMap(),
        lastActiveAt = Instant.now()
    )

    // ── extractUserId ───────────────────────────────────────────────

    @Nested
    inner class ExtractUserId {

        @Test
        fun `null userId throws UnauthorizedException`() {
            every { httpRequest.getAttribute("userId") } returns null

            assertThatThrownBy {
                controller.getStats(httpRequest)
            }.isInstanceOf(UnauthorizedException::class.java)
        }

        @Test
        fun `wrong type userId throws UnauthorizedException`() {
            every { httpRequest.getAttribute("userId") } returns "not-uuid"

            assertThatThrownBy {
                controller.getStats(httpRequest)
            }.isInstanceOf(UnauthorizedException::class.java)
        }
    }

    // ── getStats ────────────────────────────────────────────────────

    @Nested
    inner class GetStats {

        @Test
        fun `success returns stats`() {
            mockAuth()
            val stats = createStats()
            every { userStatsRepository.findByUserId(userId) } returns stats

            val result = controller.getStats(httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body!!.userId).isEqualTo(userId)
            assertThat(result.body!!.streak).isEqualTo(3)
            assertThat(result.body!!.readinessScore).isEqualTo(72.0)
        }

        @Test
        fun `not found throws NotFoundException`() {
            mockAuth()
            every { userStatsRepository.findByUserId(userId) } returns null

            assertThatThrownBy {
                controller.getStats(httpRequest)
            }.isInstanceOf(NotFoundException::class.java)
                .hasMessageContaining("Stats not found")
        }
    }

    // ── updateStats ─────────────────────────────────────────────────

    @Nested
    inner class UpdateStats {

        @Test
        fun `updates all provided fields`() {
            mockAuth()
            val stats = createStats()
            every { userStatsRepository.findByUserIdForUpdate(userId) } returns stats
            every { userStatsRepository.save(any()) } answers { firstArg() }

            val body = UpdateStatsRequest(
                history = listOf(mapOf("q" to 1), mapOf("q" to 2)),
                streak = 5
            )

            val result = controller.updateStats(body, httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(stats.history).hasSize(2)
            assertThat(stats.streak).isEqualTo(5)
            verifyOrder {
                readinessUpdater.refresh(stats)
                userStatsRepository.save(stats)
            }
            assertThat(stats.lastActiveAt).isNotNull()
            verify { auditLogger.log(eq("STATS_UPDATED"), eq(userId), any(), any(), any()) }
        }

        @Test
        fun `updates only provided fields leaving others unchanged`() {
            mockAuth()
            val stats = createStats()
            val originalHistory = stats.history
            every { userStatsRepository.findByUserIdForUpdate(userId) } returns stats
            every { userStatsRepository.save(any()) } answers { firstArg() }

            val body = UpdateStatsRequest(streak = 10) // only streak

            controller.updateStats(body, httpRequest)

            assertThat(stats.streak).isEqualTo(10)
            assertThat(stats.history).isEqualTo(originalHistory) // unchanged
        }

        @Test
        fun `not found throws NotFoundException`() {
            mockAuth()
            every { userStatsRepository.findByUserIdForUpdate(userId) } returns null

            assertThatThrownBy {
                controller.updateStats(UpdateStatsRequest(), httpRequest)
            }.isInstanceOf(NotFoundException::class.java)
        }
    }

    // ── updateStreak ────────────────────────────────────────────────

    @Nested
    inner class UpdateStreak {

        @Test
        fun `updates streak value`() {
            mockAuth()
            val stats = createStats()
            every { userStatsRepository.findByUserIdForUpdate(userId) } returns stats
            every { userStatsRepository.save(any()) } answers { firstArg() }

            val result = controller.updateStreak(mapOf("streak" to 7), httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(stats.streak).isEqualTo(7)
            assertThat(stats.lastActiveAt).isNotNull()
        }

        @Test
        fun `missing streak key does not change streak`() {
            mockAuth()
            val stats = createStats()
            every { userStatsRepository.findByUserIdForUpdate(userId) } returns stats
            every { userStatsRepository.save(any()) } answers { firstArg() }

            controller.updateStreak(emptyMap(), httpRequest)

            assertThat(stats.streak).isEqualTo(3) // original value
        }

        @Test
        fun `not found throws NotFoundException`() {
            mockAuth()
            every { userStatsRepository.findByUserIdForUpdate(userId) } returns null

            assertThatThrownBy {
                controller.updateStreak(mapOf("streak" to 1), httpRequest)
            }.isInstanceOf(NotFoundException::class.java)
        }
    }

    // ── appendHistory ───────────────────────────────────────────────

    @Nested
    inner class AppendHistory {

        @Test
        fun `appends entry to history`() {
            mockAuth()
            val stats = createStats()
            val originalSize = stats.history.size
            every { userStatsRepository.findByUserIdForUpdate(userId) } returns stats
            every { userStatsRepository.save(any()) } answers { firstArg() }

            val entry = mapOf<String, Any>("question" to "q2", "correct" to true)
            val result = controller.appendHistory(entry, httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(stats.history.size).isEqualTo(originalSize + 1)
            assertThat(stats.history.last()).isEqualTo(entry)
            verifyOrder {
                readinessUpdater.refresh(match { it.history.last() == entry })
                userStatsRepository.save(stats)
            }
            verify { auditLogger.log(eq("HISTORY_APPENDED"), eq(userId), any(), any(), any()) }
        }

        private val sent = mapOf<String, Any>("timestamp" to "2026-12-27T10:00:00.000Z", "topic" to "Pharm")

        @Test
        fun `ignores an entry it already has`() {
            mockAuth()
            val stats = createStats()
            // Only the timestamp and topic count: other values may come back from JSONB as another type.
            stats.history = listOf(sent + ("score" to 1))
            every { userStatsRepository.findByUserIdForUpdate(userId) } returns stats

            val result = controller.appendHistory(sent + ("score" to 1.0), httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body).isSameAs(stats)
            assertThat(stats.history).containsExactly(sent + ("score" to 1))
            verify(exactly = 0) { userStatsRepository.save(any()) }
            verify(exactly = 0) { auditLogger.log(any(), any(), any(), any(), any()) }
        }

        @Test
        fun `appends another topic with the same timestamp`() {
            mockAuth()
            val stats = createStats()
            stats.history = listOf(sent)
            every { userStatsRepository.findByUserIdForUpdate(userId) } returns stats
            every { userStatsRepository.save(any()) } answers { firstArg() }

            controller.appendHistory(sent + ("topic" to "Cardio"), httpRequest)

            assertThat(stats.history).containsExactly(sent, sent + ("topic" to "Cardio"))
        }

        @Test
        fun `appends an entry without a timestamp every time`() {
            mockAuth()
            val stats = createStats()
            every { userStatsRepository.findByUserIdForUpdate(userId) } returns stats
            every { userStatsRepository.save(any()) } answers { firstArg() }
            val entry = mapOf<String, Any>("topic" to "Pharm")

            repeat(2) { controller.appendHistory(entry, httpRequest) }

            assertThat(stats.history.takeLast(2)).containsExactly(entry, entry)
        }

        @Test
        fun `not found throws NotFoundException`() {
            mockAuth()
            every { userStatsRepository.findByUserIdForUpdate(userId) } returns null

            assertThatThrownBy {
                controller.appendHistory(mapOf<String, Any>("q" to 1), httpRequest)
            }.isInstanceOf(NotFoundException::class.java)
        }
    }
}
