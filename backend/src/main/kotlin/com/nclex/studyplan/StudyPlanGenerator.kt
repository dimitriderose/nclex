package com.nclex.studyplan

import com.nclex.question.QuestionGenerationService
import com.nclex.question.subtopicKey
import com.nclex.stats.sumCredit
import com.nclex.stats.AnsweredQuestion
import com.nclex.stats.ReadinessScoreService
import com.nclex.stats.practiceTopicName
import com.nclex.textbook.TextbookChapter
import org.springframework.stereotype.Component
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import kotlin.math.ceil
import kotlin.math.roundToInt

enum class ExamDateStatus { NOT_SET, UPCOMING, TODAY, PAST }

/** In plan order: a weak topic comes first, then one we know too little about, and so on. */
enum class PlanLevel { PRIORITY, EXPLORE, REINFORCE, REVIEW }

/** One answer in [topic], tagged with the drug class or condition it was about. */
data class FocusAnswer(val topic: String, val area: String, val credit: Double)

data class Accuracy(val name: String, val correct: Double, val answered: Int) {
    val percent: Int = if (answered == 0) 0 else (correct * 100 / answered).roundToInt()
}

data class PlanItem(
    val topic: String,
    val level: PlanLevel,
    val questionCount: Int,
    val estimatedMinutes: Int,
    /** Over the most recent answers in this topic, so the plan follows improvement. */
    val correct: Double,
    val answered: Int,
    /** Null until there are enough answers for the percentage to mean something. */
    val accuracyPercent: Int?,
    val focusAreas: List<Accuracy>,
    /** Filled in by [StudyPlanService]. */
    val reading: TextbookChapter? = null
)

data class StudyPlan(
    val examDate: LocalDate?,
    val examStatus: ExamDateStatus,
    val daysToExam: Long?,
    val dailyStudyMinutes: Int,
    val dailyQuestionGoal: Int,
    val answeredToday: Int,
    /** The student's day of their oldest answer. */
    val firstAnsweredOn: LocalDate?,
    val enoughHistory: Boolean,
    val estimatedMinutes: Int,
    val weakestStep: Accuracy?,
    val items: List<PlanItem>
)

/**
 * Builds today's study plan (PRD 5.7.2). Nothing is stored: the plan is worked out from the
 * student's practice, exam and case study answers on every request, which is what makes it
 * change after each session.
 */
@Component
class StudyPlanGenerator {

    companion object {
        private val TOPIC_WEIGHTS = ReadinessScoreService.NCLEX_WEIGHTS.mapKeys { practiceTopicName(it.key) }

        /** Assumed pace, including a look at the rationale. */
        private const val MINUTES_PER_QUESTION = 1.5

        /** Question counts are handed out in blocks of this size. */
        private const val BLOCK = 5

        private const val RECENT_ANSWERS = 50

        /** Fewer than [RECENT_ANSWERS], or a drug class would take too long to show improvement. */
        private const val RECENT_FOCUS_ANSWERS = 20
        private const val MIN_ANSWERS = 10
        private const val MIN_FOCUS_ANSWERS = 5
        private const val MAX_FOCUS_AREAS = 2

        // Bands from the topic breakdown in PRD 5.13.3.
        private const val WEAK_BELOW = 60
        private const val STRONG_FROM = 80
    }

    /** [focusAnswers] must be newest first; [answers] may be in any order. */
    fun generate(
        answers: List<AnsweredQuestion>,
        focusAnswers: List<FocusAnswer>,
        examDate: LocalDate?,
        dailyStudyMinutes: Int,
        now: Instant,
        zone: ZoneId
    ): StudyPlan {
        val today = now.atZone(zone).toLocalDate()
        val newestFirst = answers.sortedByDescending { it.answeredAt }
        val todayByTopic = newestFirst
            .filter { it.answeredAt.atZone(zone).toLocalDate() == today }
            .groupingBy { it.topic }
            .eachCount()
        val answeredToday = todayByTopic.values.sum()

        val questionGoal = (dailyStudyMinutes / MINUTES_PER_QUESTION).toInt()
        val ranked = rankTopics(newestFirst)
        val focusByTopic = focusAnswers.groupBy { it.topic }

        var left = questionGoal - answeredToday
        val items = ranked.zip(shareOut(questionGoal, topicCount(dailyStudyMinutes))).mapNotNull { (topic, share) ->
            val count = minOf(share - (todayByTopic[topic.accuracy.name] ?: 0), left)
            if (count <= 0) return@mapNotNull null
            left -= count
            PlanItem(
                topic = topic.accuracy.name,
                level = topic.level,
                questionCount = count,
                estimatedMinutes = minutesFor(count),
                correct = topic.accuracy.correct,
                answered = topic.accuracy.answered,
                accuracyPercent = topic.accuracy.percent.takeIf { topic.level != PlanLevel.EXPLORE },
                focusAreas = weakAreas(focusByTopic[topic.accuracy.name].orEmpty())
            )
        }

        val daysToExam = examDate?.let { ChronoUnit.DAYS.between(today, it) }
        return StudyPlan(
            examDate = examDate,
            examStatus = when {
                daysToExam == null -> ExamDateStatus.NOT_SET
                daysToExam < 0 -> ExamDateStatus.PAST
                daysToExam == 0L -> ExamDateStatus.TODAY
                else -> ExamDateStatus.UPCOMING
            },
            daysToExam = daysToExam?.takeIf { it >= 0 },
            dailyStudyMinutes = dailyStudyMinutes,
            dailyQuestionGoal = questionGoal,
            answeredToday = answeredToday,
            // A client clock can put practice history in the future.
            firstAnsweredOn = newestFirst.map { it.answeredAt.atZone(zone).toLocalDate() }.lastOrNull { it <= today },
            enoughHistory = ranked.any { it.level != PlanLevel.EXPLORE },
            estimatedMinutes = minutesFor(items.sumOf { it.questionCount }),
            weakestStep = weakestStep(newestFirst),
            items = items
        )
    }

    private data class RankedTopic(val accuracy: Accuracy, val level: PlanLevel, val expectedGain: Double)

    private fun rankTopics(newestFirst: List<AnsweredQuestion>): List<RankedTopic> {
        val byTopic = newestFirst.groupBy { it.topic }
        return TOPIC_WEIGHTS.map { (topic, weight) ->
            val accuracy = recentAccuracy(topic, byTopic[topic].orEmpty())
            val level = when {
                accuracy.answered < MIN_ANSWERS -> PlanLevel.EXPLORE
                accuracy.percent < WEAK_BELOW -> PlanLevel.PRIORITY
                accuracy.percent < STRONG_FROM -> PlanLevel.REINFORCE
                else -> PlanLevel.REVIEW
            }
            // With few answers there is no accuracy to go on, so exam weight alone decides.
            val gap = if (level == PlanLevel.EXPLORE) 1.0 else 1 - accuracy.correct / accuracy.answered
            RankedTopic(accuracy, level, weight * gap)
        }.sortedWith(compareBy<RankedTopic> { it.level }.thenByDescending { it.expectedGain })
    }

    private fun recentAccuracy(name: String, newestFirst: List<AnsweredQuestion>): Accuracy {
        val recent = newestFirst.take(RECENT_ANSWERS)
        return Accuracy(name, recent.sumOf { it.credit }, recent.size)
    }

    private fun weakestStep(newestFirst: List<AnsweredQuestion>): Accuracy? =
        newestFirst
            .filter { it.ncjmmStep in QuestionGenerationService.NCJMM_STEPS }
            .groupBy { it.ncjmmStep!! }
            .map { (step, stepAnswers) -> recentAccuracy(step, stepAnswers) }
            .filter { it.answered >= MIN_ANSWERS && it.percent < STRONG_FROM }
            .minByOrNull { it.percent }

    private fun weakAreas(answers: List<FocusAnswer>): List<Accuracy> =
        answers
            .groupBy { subtopicKey(it.area) }
            .values
            // Newest first, so this is the latest answers.
            .map { inArea -> recentAreaAccuracy(inArea.take(RECENT_FOCUS_ANSWERS)) }
            .filter { it.answered >= MIN_FOCUS_ANSWERS && it.percent < STRONG_FROM }
            .sortedBy { it.percent }
            .take(MAX_FOCUS_AREAS)

    private fun recentAreaAccuracy(recent: List<FocusAnswer>) =
        Accuracy(recent.first().area, recent.sumCredit { it.credit }, recent.size)

    private fun topicCount(minutes: Int) = when {
        minutes <= 15 -> 2
        minutes <= 60 -> 3
        else -> 4
    }

    /**
     * Splits the day's questions in blocks, most to the first topic: for three topics the
     * shares are 3:2:1. Blocks left over from rounding down go to the largest remainders.
     */
    private fun shareOut(questions: Int, topics: Int): List<Int> {
        val blocks = questions / BLOCK
        val exact = (topics downTo 1).map { blocks * it / (topics * (topics + 1) / 2.0) }
        val whole = exact.map { it.toInt() }.toMutableList()
        exact.indices
            .sortedByDescending { exact[it] - whole[it] }
            .take(blocks - whole.sum())
            .forEach { whole[it]++ }
        return whole.map { it * BLOCK }
    }

    private fun minutesFor(questions: Int) = ceil(questions * MINUTES_PER_QUESTION).toInt()
}
