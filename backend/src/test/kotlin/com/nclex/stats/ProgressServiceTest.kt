package com.nclex.stats

import com.nclex.model.NgnResult
import com.nclex.model.ReadinessSnapshot
import com.nclex.model.UserStats
import com.nclex.repository.NgnResultRepository
import com.nclex.repository.QuestionAttemptRepository
import com.nclex.repository.ReadinessSnapshotRepository
import com.nclex.repository.UserStatsRepository
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.CsvSource
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.UUID

class ProgressServiceTest {

    private val userStatsRepository: UserStatsRepository = mockk()
    private val questionAttemptRepository: QuestionAttemptRepository = mockk()
    private val ngnResultRepository: NgnResultRepository = mockk()
    private val loader = StudentAnswersLoader(questionAttemptRepository, ngnResultRepository)
    private val readinessSnapshotRepository: ReadinessSnapshotRepository = mockk()
    private val service = ProgressService(
        userStatsRepository, loader, ReadinessUpdater(loader, ReadinessScoreService(), userStatsRepository),
        readinessSnapshotRepository
    )
    private val userId = UUID.randomUUID()
    private val now: Instant = Instant.parse("2026-12-22T15:00:00Z")

    @BeforeEach
    fun setUp() {
        every { userStatsRepository.findByUserId(userId) } returns null
        every { questionAttemptRepository.findRecentWithQuestion(userId, any()) } returns emptyList()
        every { questionAttemptRepository.findExamWithQuestion(userId) } returns emptyList()
        givenResults()
        givenSnapshots()
    }

    /** Newest first, as the repository returns them. */
    private fun givenSnapshots(vararg snapshots: ReadinessSnapshot) {
        every { readinessSnapshotRepository.findByUserIdOrderBySnapshotDateDesc(userId) } returns
            snapshots.sortedByDescending { it.snapshotDate }
    }

    private fun snapshot(
        date: String,
        score: Double,
        perTopic: Int = 20,
        createdAt: String = "${date}T04:00:00Z"
    ) = ReadinessSnapshot(
        userId = userId, createdAt = Instant.parse(createdAt), snapshotDate = LocalDate.parse(date), readinessScore = score, readinessBand = "Low",
        topicBreakdown = listOf("Management of Care", "Physiological Adaptation", "Basic Care and Comfort")
            .associateWith { mapOf("correct" to 1, "total" to perTopic) }
    )

    private fun givenUnlockingResults() = givenResults(
        *Array(50) {
            val topic = listOf("Sepsis", "Maternal Health", "Postoperative Care")[it % 3]
            result("2026-12-22T11:00:00Z", topic = topic)
        }
    )

    private fun givenResults(vararg results: NgnResult) {
        every { ngnResultRepository.findByUserId(userId) } returns results.toList()
    }

    private fun result(
        at: String,
        topic: String = "Sepsis",
        score: Int = 1,
        maxScore: Int = 1,
        step: String? = null
    ) = NgnResult(
        userId = userId, caseId = "case", questionId = UUID.randomUUID().toString(), topic = topic,
        ncjmmStep = step, score = score, maxScore = maxScore, answeredAt = Instant.parse(at)
    )

    @Test
    fun `nothing answered means no readiness and all six steps empty`() {
        val progress = service.getProgress(userId, ZoneOffset.UTC, now)

        assertThat(progress.readiness).isNull()
        assertThat(progress.readinessUnlock).isEqualTo(
            ReadinessScoreService.ReadinessUnlock(questionsAnswered = 0, topicsCovered = 0)
        )
        assertThat(progress.questionsAnswered).isZero()
        assertThat(progress.streak).isZero()
        assertThat(progress.topics).isEmpty()
        assertThat(progress.activity).isEmpty()
        assertThat(progress.ncjmmSteps.map { it.step }).containsExactly(
            "recognize_cues", "analyze_cues", "prioritize_hypotheses",
            "generate_solutions", "take_action", "evaluate_outcomes"
        )
        assertThat(progress.ncjmmSteps).allMatch { it.total == 0 }
    }

    @Test
    fun `case results count with partial credit, under their Client Needs category`() {
        every { userStatsRepository.findByUserId(userId) } returns UserStats(
            userId = userId,
            history = listOf(
                mapOf(
                    "topic" to "Pharmacological and Parenteral Therapies", "correct" to true,
                    "timestamp" to "2026-12-22T10:00:00Z"
                )
            )
        )
        givenResults(
            result("2026-12-22T11:00:00Z", score = 1, maxScore = 2, step = "take_action"),
            result("2026-12-22T11:00:00Z", topic = "MATERNAL HEALTH"),
            result("2026-12-22T11:00:00Z", topic = "postoperative care", score = 0)
        )

        val progress = service.getProgress(userId, ZoneOffset.UTC, now)

        assertThat(progress.questionsAnswered).isEqualTo(4)
        assertThat(progress.topics).containsExactlyInAnyOrder(
            TopicProgress("Pharmacological Therapies", 1.0, 1),
            TopicProgress("Physiological Adaptation", 0.5, 1),
            TopicProgress("Health Promotion and Maintenance", 1.0, 1),
            TopicProgress("Reduction of Risk Potential", 0.0, 1)
        )
        assertThat(progress.ncjmmSteps).contains(StepProgress("take_action", 0.5, 1))
        assertThat(progress.activity).containsExactly(DayActivity(LocalDate.parse("2026-12-22"), 4, 2.5))
        assertThat(progress.readiness).isNull()
        assertThat(progress.readinessUnlock).isEqualTo(
            ReadinessScoreService.ReadinessUnlock(questionsAnswered = 4, topicsCovered = 4)
        )
        verify(exactly = 1) { ngnResultRepository.findByUserId(userId) }
    }

    @Test
    fun `readiness is shown once 50 answers cover 3 topics`() {
        givenUnlockingResults()

        val progress = service.getProgress(userId, ZoneOffset.UTC, now)

        assertThat(progress.readinessUnlock).isNull()
        assertThat(progress.readiness!!.score).isPositive()
    }

    @ParameterizedTest
    @CsvSource(
        // Today and the two days before.
        "2026-12-22 2026-12-21 2026-12-20, 3",
        // Nothing yet today, so the run up to yesterday still stands.
        "2026-12-21 2026-12-20, 2",
        "2026-12-20 2026-12-19, 0",
        "2026-12-22 2026-12-20, 1"
    )
    fun `streak counts consecutive days ending today or yesterday`(days: String, streak: Int) {
        givenResults(*days.split(" ").map { result("${it}T12:00:00Z") }.toTypedArray())

        assertThat(service.getProgress(userId, ZoneOffset.UTC, now).streak).isEqualTo(streak)
    }

    @Test
    fun `days are the student's days`() {
        // Both are on the 22nd in UTC; in New York the first is still the evening of the 21st.
        givenResults(result("2026-12-22T04:00:00Z"), result("2026-12-22T06:00:00Z"))

        val utc = service.getProgress(userId, ZoneOffset.UTC, now)
        val newYork = service.getProgress(userId, ZoneId.of("America/New_York"), now)

        assertThat(utc.streak).isEqualTo(1)
        assertThat(utc.activity).containsExactly(DayActivity(LocalDate.parse("2026-12-22"), 2, 2.0))
        assertThat(newYork.streak).isEqualTo(2)
        assertThat(newYork.activity).containsExactly(
            DayActivity(LocalDate.parse("2026-12-21"), 1, 1.0),
            DayActivity(LocalDate.parse("2026-12-22"), 1, 1.0)
        )
    }

    @Test
    fun `activity covers every answered day up to today, oldest first`() {
        givenResults(
            result("2026-12-22T12:00:00Z"),
            result("2026-11-22T12:00:00Z"),
            result("2025-03-01T12:00:00Z"),
            // A client clock can put practice history in the future.
            result("2026-12-25T12:00:00Z")
        )

        val progress = service.getProgress(userId, ZoneOffset.UTC, now)

        assertThat(progress.activity.map { it.date.toString() })
            .containsExactly("2025-03-01", "2026-11-22", "2026-12-22")
        assertThat(progress.questionsAnswered).isEqualTo(4)
    }

    @Test
    fun `the trend is the stored scores, oldest first, ending with the live score`() {
        givenUnlockingResults()
        givenSnapshots(snapshot("2026-12-20", 55.0), snapshot("2026-10-01", 40.0), snapshot("2026-12-21", 58.0))

        val progress = service.getProgress(userId, ZoneOffset.UTC, now)

        assertThat(progress.readinessTrend).containsExactly(
            ReadinessPoint(LocalDate.parse("2026-09-30"), 40.0),
            ReadinessPoint(LocalDate.parse("2026-12-19"), 55.0),
            ReadinessPoint(LocalDate.parse("2026-12-20"), 58.0),
            ReadinessPoint(LocalDate.parse("2026-12-22"), progress.readiness!!.score)
        )
        verify(exactly = 1) { readinessSnapshotRepository.findByUserIdOrderBySnapshotDateDesc(userId) }
    }

    @Test
    fun `the live score replaces snapshots dated today or later`() {
        givenUnlockingResults()
        givenSnapshots(snapshot("2026-12-22", 58.0), snapshot("2026-12-23", 59.0), snapshot("2026-12-24", 60.0))

        val progress = service.getProgress(userId, ZoneOffset.UTC, now)

        assertThat(progress.readinessTrend).containsExactly(
            ReadinessPoint(LocalDate.parse("2026-12-21"), 58.0),
            ReadinessPoint(LocalDate.parse("2026-12-22"), progress.readiness!!.score)
        )
    }

    @Test
    fun `a 4 AM snapshot is shown on the day before, wherever the student is`() {
        givenSnapshots(
            snapshot("2026-12-22", 58.0, createdAt = "2026-12-22T04:00:00Z"),
            snapshot("2026-07-15", 40.0, createdAt = "2026-07-15T04:00:00Z")
        )
        val nextDay = Instant.parse("2026-12-23T15:00:00Z")

        // New York is five hours behind UTC in December and four in July.
        for (zone in listOf("UTC", "America/New_York", "America/Los_Angeles", "Asia/Kolkata")) {
            val trend = service.getProgress(userId, ZoneId.of(zone), nextDay).readinessTrend

            assertThat(trend).describedAs(zone).containsExactly(
                ReadinessPoint(LocalDate.parse("2026-07-14"), 40.0),
                ReadinessPoint(LocalDate.parse("2026-12-21"), 58.0)
            )
        }
    }

    @Test
    fun `the newest of two snapshots dated the same day wins`() {
        givenSnapshots(
            snapshot("2026-12-21", 61.0, createdAt = "2026-12-21T04:00:00Z"),
            snapshot("2026-12-20", 55.0, createdAt = "2026-12-20T13:00:00Z")
        )

        val progress = service.getProgress(userId, ZoneOffset.UTC, now)

        assertThat(progress.readinessTrend).containsExactly(ReadinessPoint(LocalDate.parse("2026-12-20"), 61.0))
    }

    @Test
    fun `the trend leaves out snapshots saved while the score was locked`() {
        givenSnapshots(snapshot("2026-12-20", 70.0, perTopic = 5), snapshot("2026-12-21", 58.0))

        val progress = service.getProgress(userId, ZoneOffset.UTC, now)

        assertThat(progress.readinessTrend).containsExactly(ReadinessPoint(LocalDate.parse("2026-12-20"), 58.0))
    }

    @Test
    fun `there is no live point while the score is locked`() {
        givenResults(result("2026-12-22T11:00:00Z"))

        assertThat(service.getProgress(userId, ZoneOffset.UTC, now).readinessTrend).isEmpty()
    }

    @Test
    fun `today is the student's day, and the exam date comes from their stats`() {
        every { userStatsRepository.findByUserId(userId) } returns
            UserStats(userId = userId, examDate = LocalDate.parse("2027-01-31"))
        givenSnapshots(snapshot("2026-12-21", 50.0), snapshot("2026-12-22", 51.0))
        val justAfterMidnightUtc = Instant.parse("2026-12-22T02:00:00Z")

        val utc = service.getProgress(userId, ZoneOffset.UTC, justAfterMidnightUtc)
        val newYork = service.getProgress(userId, ZoneId.of("America/New_York"), justAfterMidnightUtc)

        assertThat(utc.today).isEqualTo(LocalDate.parse("2026-12-22"))
        assertThat(utc.examDate).isEqualTo(LocalDate.parse("2027-01-31"))
        assertThat(utc.readinessTrend.map { it.date.toString() }).containsExactly("2026-12-20", "2026-12-21")
        assertThat(newYork.today).isEqualTo(LocalDate.parse("2026-12-21"))
        assertThat(newYork.readinessTrend.map { it.date.toString() }).containsExactly("2026-12-20")
    }

    @Test
    fun `no exam date when none is set`() {
        assertThat(service.getProgress(userId, ZoneOffset.UTC, now).examDate).isNull()
    }
}
