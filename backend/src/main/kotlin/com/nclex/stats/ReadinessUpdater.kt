package com.nclex.stats

import com.nclex.model.UserStats
import com.nclex.repository.UserStatsRepository
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.util.UUID

/**
 * Works out topic scores, clinical judgment scores and readiness from what the student has
 * actually answered. These are never taken from the client (TDD 8).
 */
@Service
class ReadinessUpdater(
    private val studentAnswersLoader: StudentAnswersLoader,
    private val readinessScoreService: ReadinessScoreService,
    private val userStatsRepository: UserStatsRepository
) {
    /** Sets the scores on [stats]; saving it is up to the caller. */
    fun refresh(stats: UserStats): ReadinessScoreService.ReadinessResult =
        refresh(stats, studentAnswersLoader.load(stats).all)

    /** For a caller that has already loaded the student's [answers]. */
    fun refresh(stats: UserStats, answers: List<AnsweredQuestion>): ReadinessScoreService.ReadinessResult {
        val byTopic = answers.groupBy { it.topic }
        val byStep = answers.groupBy { it.ncjmmStep }

        stats.topicScores = ReadinessScoreService.NCLEX_WEIGHTS.keys.associateWith { tally(byTopic[practiceTopicName(it)]) }
        stats.ncjmmScores = ReadinessScoreService.NCJMM_WEIGHTS.keys.associateWith { tally(byStep[stepKey(it)]) }
        val result = readinessScoreService.calculateReadiness(stats, questionsAnswered = answers.size)
        // 0 stands for "no score yet": a real score is always above it.
        stats.readinessScore = if (result.unlock == null) result.score else 0.0
        return result
    }

    /**
     * Exam and case study answers don't pass through /api/stats, so finishing an exam or
     * answering a case question (which uses this too) updates the scores here.
     */
    @Transactional
    fun recordExam(userId: UUID) {
        val stats = userStatsRepository.findByUserIdForUpdate(userId) ?: return
        stats.lastActiveAt = Instant.now()
        stats.updatedAt = Instant.now()
        refresh(stats)
        userStatsRepository.save(stats)
    }

    private fun tally(answers: List<AnsweredQuestion>?): Map<String, Number> =
        mapOf("correct" to answers.orEmpty().sumCredit { it.credit }, "total" to answers.orEmpty().size)

    /** "Recognize Cues" is stored on answers as recognize_cues. */
    private fun stepKey(label: String) = label.lowercase().replace(' ', '_')
}
