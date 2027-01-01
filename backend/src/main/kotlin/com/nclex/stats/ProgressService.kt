package com.nclex.stats

import com.nclex.model.UserStats
import com.nclex.question.QuestionGenerationService
import com.nclex.repository.UserStatsRepository
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

data class TopicProgress(val topic: String, val correct: Double, val total: Int)

data class StepProgress(val step: String, val correct: Double, val total: Int)

data class DayActivity(val date: LocalDate, val count: Int, val correct: Double)

data class TypeProgress(val type: String, val correct: Double, val total: Int)

/** The groups of PRD 5.13; pharmacology questions are drug-focused multiple choice. */
private val TYPE_GROUPS = listOf("mc", "sata", CASE_TYPE, "dosage")

/** A longer break than this between answers starts a new session. */
private val SESSION_BREAK = Duration.ofMinutes(30)

data class Progress(
    val questionsAnswered: Int,
    val streak: Int,
    val topics: List<TopicProgress>,
    val ncjmmSteps: List<StepProgress>,
    val activity: List<DayActivity>,
    val today: LocalDate,
    val examDate: LocalDate?,
    val questionTypes: List<TypeProgress>,
    val sessions: Int
)

@Service
class ProgressService(
    private val userStatsRepository: UserStatsRepository,
    private val studentAnswersLoader: StudentAnswersLoader
) {
    @Transactional(readOnly = true)
    fun getProgress(userId: UUID, zone: ZoneId, now: Instant = Instant.now()): Progress {
        val stats = userStatsRepository.findByUserId(userId) ?: UserStats(userId = userId)
        val answers = studentAnswersLoader.load(stats).all

        val today = now.atZone(zone).toLocalDate()
        val perDay = answers.groupBy { it.answeredAt.atZone(zone).toLocalDate() }
        val byStep = answers.groupBy { it.ncjmmStep }
        val byType = answers.groupBy { if (it.questionType == "pharmacology") "mc" else it.questionType }

        return Progress(
            questionsAnswered = answers.size,
            streak = streak(perDay.keys, today),
            topics = answers.groupBy { it.topic }
                .map { (topic, inTopic) -> TopicProgress(topic, inTopic.sumCredit { it.credit }, inTopic.size) },
            ncjmmSteps = QuestionGenerationService.NCJMM_STEPS.map { step ->
                val inStep = byStep[step].orEmpty()
                StepProgress(step, inStep.sumCredit { it.credit }, inStep.size)
            },
            activity = perDay
                .filterKeys { it <= today }
                .toSortedMap()
                .map { (date, onDay) -> DayActivity(date, onDay.size, onDay.sumCredit { it.credit }) },
            today = today,
            examDate = stats.examDate,
            questionTypes = TYPE_GROUPS.map { type ->
                val ofType = byType[type].orEmpty()
                TypeProgress(type, ofType.sumCredit { it.credit }, ofType.size)
            },
            sessions = sessions(answers.map { it.answeredAt })
        )
    }

    private fun sessions(times: List<Instant>): Int {
        if (times.isEmpty()) return 0
        return 1 + times.sorted().zipWithNext().count { (a, b) -> Duration.between(a, b) > SESSION_BREAK }
    }

    /** Still running if the last answer was yesterday: today isn't over. */
    private fun streak(days: Set<LocalDate>, today: LocalDate): Int {
        val last = if (today in days) today else today.minusDays(1)
        return generateSequence(last) { it.minusDays(1) }.takeWhile { it in days }.count()
    }
}
