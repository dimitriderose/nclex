package com.nclex.stats

import com.nclex.model.UserStats
import com.nclex.repository.AttemptedQuestion
import com.nclex.repository.NgnResultRepository
import com.nclex.repository.QuestionAttemptRepository
import com.nclex.repository.UserStatsRepository
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID

class ReadinessUpdaterTest {

    private val userStatsRepository: UserStatsRepository = mockk()
    private val ngnResultRepository: NgnResultRepository = mockk()
    private val questionAttemptRepository: QuestionAttemptRepository = mockk()
    private val updater = ReadinessUpdater(
        StudentAnswersLoader(questionAttemptRepository, ngnResultRepository), ReadinessScoreService(), userStatsRepository
    )
    private val userId = UUID.randomUUID()

    init {
        every { ngnResultRepository.findByUserId(userId) } returns emptyList()
    }

    private data class Attempt(
        override val topic: String,
        override val correct: Boolean,
        override val source: String,
        override val ncjmmStep: String? = "take_action",
        override val subtopic: String? = null,
        override val questionType: String = "mc",
        override val stem: String = "Stem",
        override val attemptedAt: Instant = Instant.now(),
        override val credit: Double = if (correct) 1.0 else 0.0
    ) : AttemptedQuestion

    private fun practice(topic: String, correct: Int, total: Int, step: String = "recognize_cues") = List(total) {
        mapOf<String, Any>(
            "topic" to topic, "correct" to (it < correct), "timestamp" to Instant.now().toString(), "ncjmmStep" to step
        )
    }

    private fun givenAttempts(vararg attempts: AttemptedQuestion) {
        every { questionAttemptRepository.findRecentWithQuestion(userId, any()) } returns attempts.toList()
        every { questionAttemptRepository.findExamWithQuestion(userId) } returns attempts.filter { it.source == "exam" }
    }

    @BeforeEach
    fun setUp() {
        givenAttempts()
    }

    @Test
    fun `scores come from practice history and exam attempts, without counting practice twice`() {
        givenAttempts(
            Attempt("Management of Care", correct = true, source = "exam"),
            Attempt("Management of Care", correct = false, source = "practice")
        )
        val stats = UserStats(userId = userId, history = practice("Management of Care", 6, 9), lastActiveAt = Instant.now())

        val result = updater.refresh(stats)

        assertThat(stats.topicScores["Management of Care"]).isEqualTo(mapOf("correct" to 7.0, "total" to 10))
        assertThat(stats.ncjmmScores["Recognize Cues"]).isEqualTo(mapOf("correct" to 6.0, "total" to 9))
        assertThat(stats.ncjmmScores["Take Action"]).isEqualTo(mapOf("correct" to 1.0, "total" to 1))
        assertThat(result.topicBreakdown["Management of Care"]!!.accuracy).isEqualTo(70.0)
        assertThat(result.questionsAnswered).isEqualTo(10)
        assertThat(stats.readinessScore).isZero()
    }

    @Test
    fun `the score is stored only once unlocked`() {
        fun stats(perTopic: Int) = UserStats(
            userId = userId,
            history = ReadinessScoreService.NCLEX_WEIGHTS.keys.take(5).flatMap { practice(it, 5, perTopic) }.drop(1),
            lastActiveAt = Instant.now()
        )
        val locked = stats(10).apply { readinessScore = 70.0 }
        val unlocked = stats(11)

        updater.refresh(locked)
        val result = updater.refresh(unlocked)

        assertThat(locked.readinessScore).isZero()
        assertThat(unlocked.readinessScore).isPositive().isEqualTo(result.score)
    }

    @Test
    fun `both names of the pharmacology category count as one topic`() {
        givenAttempts(Attempt("Pharmacological and Parenteral Therapies", correct = true, source = "exam"))
        val stats = UserStats(userId = userId, history = practice("Pharmacological Therapies", 1, 2))

        updater.refresh(stats)

        assertThat(stats.topicScores["Pharmacological and Parenteral Therapies"]).isEqualTo(mapOf("correct" to 2.0, "total" to 3))
    }

    @Test
    fun `a stronger student scores higher`() {
        fun score(correct: Int) = updater.refresh(
            UserStats(
                userId = userId,
                history = ReadinessScoreService.NCLEX_WEIGHTS.keys.flatMap { practice(it, correct, 10) },
                lastActiveAt = Instant.now()
            )
        ).score

        assertThat(score(9)).isGreaterThan(score(4) + 20)
    }

    @Test
    fun `finishing an exam saves the new scores and counts as activity`() {
        val topics = ReadinessScoreService.NCLEX_WEIGHTS.keys.take(3)
        givenAttempts(*Array(50) { Attempt(topics[it % 3], correct = true, source = "exam") })
        val stats = UserStats(userId = userId, lastActiveAt = Instant.now().minus(30, ChronoUnit.DAYS))
        every { userStatsRepository.findByUserIdForUpdate(userId) } returns stats
        every { userStatsRepository.save(stats) } returns stats

        updater.recordExam(userId)

        assertThat(stats.readinessScore).isPositive()
        assertThat(stats.lastActiveAt).isAfter(Instant.now().minusSeconds(60))
        verify { userStatsRepository.save(stats) }
    }

    @Test
    fun `finishing an exam without a stats row does nothing`() {
        every { userStatsRepository.findByUserIdForUpdate(userId) } returns null

        updater.recordExam(userId)

        verify(exactly = 0) { userStatsRepository.save(any()) }
    }
}
