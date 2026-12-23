package com.nclex.stats

import com.nclex.model.UserStats
import com.nclex.question.QuestionGenerationService
import com.nclex.repository.UserStatsRepository
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

data class ProgressReadiness(val score: Double, val band: String, val recommendation: String)

data class TopicProgress(val topic: String, val correct: Double, val total: Int)

data class StepProgress(val step: String, val correct: Double, val total: Int)

data class DayActivity(val date: LocalDate, val count: Int)

data class Progress(
    val readiness: ProgressReadiness?,
    /** Set while [readiness] is locked. */
    val readinessUnlock: ReadinessScoreService.ReadinessUnlock?,
    val questionsAnswered: Int,
    val streak: Int,
    val topics: List<TopicProgress>,
    val ncjmmSteps: List<StepProgress>,
    val activity: List<DayActivity>
)

@Service
class ProgressService(
    private val userStatsRepository: UserStatsRepository,
    private val studentAnswersLoader: StudentAnswersLoader,
    private val readinessUpdater: ReadinessUpdater
) {
    private companion object {
        const val ACTIVITY_DAYS = 30L
    }

    /** Read-only, so the scores that working out readiness sets on the stats are not saved. */
    @Transactional(readOnly = true)
    fun getProgress(userId: UUID, zone: ZoneId, now: Instant = Instant.now()): Progress {
        val stats = userStatsRepository.findByUserId(userId) ?: UserStats(userId = userId)
        val answers = studentAnswersLoader.load(stats).all
        val readiness = if (answers.isEmpty()) null else readinessUpdater.refresh(stats, answers)

        val today = now.atZone(zone).toLocalDate()
        val perDay = answers.groupingBy { it.answeredAt.atZone(zone).toLocalDate() }.eachCount()
        val byStep = answers.groupBy { it.ncjmmStep }

        return Progress(
            readiness = readiness?.takeIf { it.unlock == null }
                ?.let { ProgressReadiness(it.score, it.band, it.recommendation) },
            readinessUnlock = if (readiness == null) {
                ReadinessScoreService.ReadinessUnlock(questionsAnswered = 0, topicsCovered = 0)
            } else {
                readiness.unlock
            },
            questionsAnswered = answers.size,
            streak = streak(perDay.keys, today),
            topics = answers.groupBy { it.topic }
                .map { (topic, inTopic) -> TopicProgress(topic, inTopic.sumOf { it.credit }, inTopic.size) },
            ncjmmSteps = QuestionGenerationService.NCJMM_STEPS.map { step ->
                val inStep = byStep[step].orEmpty()
                StepProgress(step, inStep.sumOf { it.credit }, inStep.size)
            },
            activity = perDay
                .filterKeys { it > today.minusDays(ACTIVITY_DAYS) && it <= today }
                .toSortedMap()
                .map { (date, count) -> DayActivity(date, count) }
        )
    }

    /** Still running if the last answer was yesterday: today isn't over. */
    private fun streak(days: Set<LocalDate>, today: LocalDate): Int {
        val last = if (today in days) today else today.minusDays(1)
        return generateSequence(last) { it.minusDays(1) }.takeWhile { it in days }.count()
    }
}
