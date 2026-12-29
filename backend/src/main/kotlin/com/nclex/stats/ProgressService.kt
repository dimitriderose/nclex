package com.nclex.stats

import com.nclex.model.ReadinessSnapshot
import com.nclex.model.UserStats
import com.nclex.question.QuestionGenerationService
import com.nclex.repository.ReadinessSnapshotRepository
import com.nclex.repository.UserStatsRepository
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

/**
 * A snapshot is taken at 4 AM server time and closes the previous day's study. By then it is already
 * the next day in much of the world, so it is dated this long before it was taken.
 */
private val SNAPSHOT_DATE_OFFSET: Duration = Duration.ofHours(12)

data class ProgressReadiness(val score: Double)

data class TopicProgress(val topic: String, val correct: Double, val total: Int)

data class StepProgress(val step: String, val correct: Double, val total: Int)

data class DayActivity(val date: LocalDate, val count: Int, val correct: Double)

data class ReadinessPoint(val date: LocalDate, val score: Double)

data class Progress(
    val readiness: ProgressReadiness?,
    /** Set while [readiness] is locked. */
    val readinessUnlock: ReadinessScoreService.ReadinessUnlock?,
    val questionsAnswered: Int,
    val streak: Int,
    val topics: List<TopicProgress>,
    val ncjmmSteps: List<StepProgress>,
    val activity: List<DayActivity>,
    val today: LocalDate,
    val examDate: LocalDate?,
    /** Oldest first. */
    val readinessTrend: List<ReadinessPoint>
)

@Service
class ProgressService(
    private val userStatsRepository: UserStatsRepository,
    private val studentAnswersLoader: StudentAnswersLoader,
    private val readinessUpdater: ReadinessUpdater,
    private val readinessSnapshotRepository: ReadinessSnapshotRepository
) {
    /** Read-only, so the scores that working out readiness sets on the stats are not saved. */
    @Transactional(readOnly = true)
    fun getProgress(userId: UUID, zone: ZoneId, now: Instant = Instant.now()): Progress {
        val stats = userStatsRepository.findByUserId(userId) ?: UserStats(userId = userId)
        val answers = studentAnswersLoader.load(stats).all
        val readiness = if (answers.isEmpty()) null else readinessUpdater.refresh(stats, answers)

        val today = now.atZone(zone).toLocalDate()
        val perDay = answers.groupBy { it.answeredAt.atZone(zone).toLocalDate() }
        val byStep = answers.groupBy { it.ncjmmStep }
        val unlocked = readiness?.takeIf { it.unlock == null }

        return Progress(
            readiness = unlocked?.let { ProgressReadiness(it.score) },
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
                .filterKeys { it <= today }
                .toSortedMap()
                .map { (date, onDay) -> DayActivity(date, onDay.size, onDay.sumOf { it.credit }) },
            today = today,
            examDate = stats.examDate,
            readinessTrend = trend(userId, zone, today, unlocked?.score)
        )
    }

    /**
     * A snapshot is dated on the student's calendar, [SNAPSHOT_DATE_OFFSET] before it was taken, not
     * by the server's [ReadinessSnapshot.snapshotDate]. One point per day, the newest winning, and
     * the live score stands in for today.
     */
    private fun trend(userId: UUID, zone: ZoneId, today: LocalDate, liveScore: Double?): List<ReadinessPoint> {
        val past = readinessSnapshotRepository.findByUserIdOrderBySnapshotDateDesc(userId)
            .unlocked()
            .sortedBy { it.createdAt }
            .associate { it.createdAt.minus(SNAPSHOT_DATE_OFFSET).atZone(zone).toLocalDate() to it.readinessScore }
            .filterKeys { it < today }
            .toSortedMap()
            .map { (date, score) -> ReadinessPoint(date, score) }
        return past + listOfNotNull(liveScore?.let { ReadinessPoint(today, it) })
    }

    /** Still running if the last answer was yesterday: today isn't over. */
    private fun streak(days: Set<LocalDate>, today: LocalDate): Int {
        val last = if (today in days) today else today.minusDays(1)
        return generateSequence(last) { it.minusDays(1) }.takeWhile { it in days }.count()
    }
}
