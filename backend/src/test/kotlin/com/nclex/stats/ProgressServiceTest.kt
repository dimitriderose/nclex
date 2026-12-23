package com.nclex.stats

import com.nclex.model.NgnResult
import com.nclex.model.UserStats
import com.nclex.repository.NgnResultRepository
import com.nclex.repository.QuestionAttemptRepository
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
    private val service = ProgressService(
        userStatsRepository, loader, ReadinessUpdater(loader, ReadinessScoreService(), userStatsRepository)
    )
    private val userId = UUID.randomUUID()
    private val now: Instant = Instant.parse("2026-12-22T15:00:00Z")

    @BeforeEach
    fun setUp() {
        every { userStatsRepository.findByUserId(userId) } returns null
        every { questionAttemptRepository.findRecentWithQuestion(userId, any()) } returns emptyList()
        every { questionAttemptRepository.findExamWithQuestion(userId) } returns emptyList()
        givenResults()
    }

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
        assertThat(progress.readiness).isNull()
        assertThat(progress.readinessUnlock).isEqualTo(
            ReadinessScoreService.ReadinessUnlock(questionsAnswered = 4, topicsCovered = 4)
        )
        verify(exactly = 1) { ngnResultRepository.findByUserId(userId) }
    }

    @Test
    fun `readiness is shown once 50 answers cover 3 topics`() {
        givenResults(
            *Array(50) {
                val topic = listOf("Sepsis", "Maternal Health", "Postoperative Care")[it % 3]
                result("2026-12-22T11:00:00Z", topic = topic)
            }
        )

        val progress = service.getProgress(userId, ZoneOffset.UTC, now)

        assertThat(progress.readinessUnlock).isNull()
        assertThat(progress.readiness!!.score).isPositive()
        assertThat(progress.readiness!!.band).isNotBlank()
        assertThat(progress.readiness!!.recommendation).isNotBlank()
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
        assertThat(utc.activity).containsExactly(DayActivity(LocalDate.parse("2026-12-22"), 2))
        assertThat(newYork.streak).isEqualTo(2)
        assertThat(newYork.activity).containsExactly(
            DayActivity(LocalDate.parse("2026-12-21"), 1),
            DayActivity(LocalDate.parse("2026-12-22"), 1)
        )
    }

    @Test
    fun `activity covers the last 30 days, oldest first`() {
        givenResults(
            result("2026-12-22T12:00:00Z"),
            result("2026-11-23T12:00:00Z"),
            result("2026-11-22T12:00:00Z"),
            // A client clock can put practice history in the future.
            result("2026-12-25T12:00:00Z")
        )

        val progress = service.getProgress(userId, ZoneOffset.UTC, now)

        assertThat(progress.activity.map { it.date.toString() }).containsExactly("2026-11-23", "2026-12-22")
        assertThat(progress.questionsAnswered).isEqualTo(4)
    }
}
