package com.nclex.voice

import com.nclex.model.FlagCategory
import com.nclex.model.UserStats
import com.nclex.repository.FlaggedQuestionRepository
import com.nclex.repository.UserStatsRepository
import com.nclex.stats.CASE_TYPE
import com.nclex.stats.AnsweredQuestion
import com.nclex.stats.Progress
import com.nclex.stats.ProgressService
import com.nclex.stats.ReadinessScoreService
import com.nclex.stats.StudentAnswersLoader
import com.nclex.stats.practiceTopicName
import com.nclex.studyplan.StudyPlan
import com.nclex.studyplan.StudyPlanService
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Component
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.UUID
import kotlin.math.roundToInt

/** The 8 Client Needs categories, by the names practice uses. Other topic strings can be client-supplied text. */
val PRACTICE_CATEGORIES: List<String> = ReadinessScoreService.NCLEX_WEIGHTS.keys.map(::practiceTopicName)

data class TopicRecord(val correct: Double, val total: Int)

/** A topic to work on, with today's plan's first focus area in it, if it has one. */
data class WeakTopic(val topic: String, val focus: String? = null)

/** What Voice knows about a student. Plain counts only: never a readiness score or a percentage. */
class StudentProfile(
    val promptText: String,
    private val available: Boolean,
    private val topics: Map<String, TopicRecord> = emptyMap(),
    private val hardToday: Set<String> = emptySet(),
    private val confusedFlags: Map<String, Int> = emptyMap(),
    /** Weakest first. */
    val weakTopics: List<WeakTopic> = emptyList()
) {
    fun strugglingWith(topic: String?): Boolean {
        val name = practiceTopicName(topic ?: return false)
        val record = topics[name]
        return name in hardToday ||
            (confusedFlags[name] ?: 0) >= 2 ||
            (record != null && record.total >= 4 && record.correct * 2 < record.total)
    }

    fun practiceDetail(topic: String): String {
        if (!available) return "Practice questions on this topic"
        val record = topics[topic] ?: return "Not practiced yet"
        return "${count(record.correct)} of ${record.total} right so far"
    }

    companion object {
        val UNAVAILABLE = StudentProfile("Progress unavailable right now", available = false)
    }
}

/** Partial credit leaves fractions: one decimal at most, and no trailing ".0". */
private fun count(value: Double): String =
    BigDecimal.valueOf(value).setScale(1, RoundingMode.HALF_UP).stripTrailingZeros().toPlainString()

@Component
class VoiceStudentProfile(
    private val progressService: ProgressService,
    private val studyPlanService: StudyPlanService,
    private val studentAnswersLoader: StudentAnswersLoader,
    private val userStatsRepository: UserStatsRepository,
    private val flaggedQuestionRepository: FlaggedQuestionRepository
) {
    private val logger = LoggerFactory.getLogger(javaClass)

    private companion object {
        // The same rule as the Progress page's "Topics to work on"
        const val MIN_ANSWERS = 10
        const val WEAK_BELOW = 80
        const val MAX_WEAK_TOPICS = 3

        // A case question still counts as got from this share up; any other needs full marks
        const val CASE_RIGHT_FROM = 0.8

        // A flag reviewed this many times in a row counts as mastered
        const val MASTERED_REPETITIONS = 3
    }

    fun load(userId: UUID, zone: ZoneId, now: Instant = Instant.now()): StudentProfile = try {
        build(userId, zone, now)
    } catch (e: Exception) {
        // Voice still answers without it
        logger.error("Could not load the student's progress for Voice", e)
        StudentProfile.UNAVAILABLE
    }

    private fun build(userId: UUID, zone: ZoneId, now: Instant): StudentProfile {
        val progress = progressService.getProgress(userId, zone, now)
        val plan = studyPlanService.getPlan(userId, zone, now)
        val answers = studentAnswersLoader
            .load(userStatsRepository.findByUserId(userId) ?: UserStats(userId = userId))
            .all.filter { it.topic in PRACTICE_CATEGORIES }
        val flags = flaggedQuestionRepository
            .findByUserIdAndCategoryIn(userId, FlagCategory.STUDENT_FLAGS)
            .filter { it.repetitionCount < MASTERED_REPETITIONS }
            .groupBy { practiceTopicName(it.topic) }
            .filterKeys { it in PRACTICE_CATEGORIES }

        val topics = progress.topics
            .filter { it.topic in PRACTICE_CATEGORIES && it.total > 0 }
            .associate { it.topic to TopicRecord(it.correct, it.total) }
        val today = answers
            .filter { it.answeredAt.atZone(zone).toLocalDate() == progress.today }
            .groupBy { it.topic }
        val missedToday = today.mapValues { (_, inTopic) -> inTopic.count { it.credit < if (it.questionType == CASE_TYPE) CASE_RIGHT_FROM else 1.0 } }.filterValues { it > 0 }

        val weak = weakTopics(topics)
        val focus = plan.items.associate { practiceTopicName(it.topic) to it.focusAreas.firstOrNull()?.name }

        val text = listOf(
            summary(progress, plan),
            categories(topics, answers, progress, zone),
            weakTopicsLine(topics, weak),
            weakSteps(progress),
            "Missed today: " + PRACTICE_CATEGORIES.filter { it in missedToday }
                .joinToString("; ") { "$it ${missedToday[it]}" }.ifEmpty { "nothing" },
            "Flagged and not yet mastered: " + PRACTICE_CATEGORIES.filter { it in flags }.joinToString("; ") { topic ->
                topic + ": " + FlagCategory.STUDENT_FLAGS.mapNotNull { category ->
                    val flagged = flags.getValue(topic).count { it.category == category }
                    if (flagged == 0) null else "$flagged ${category.name.lowercase()}"
                }.joinToString(", ")
            }.ifEmpty { "nothing" },
            todaysPlan(plan)
        ).joinToString("\n")

        return StudentProfile(
            promptText = text,
            available = true,
            weakTopics = weak.map { WeakTopic(it, focus[it]) },
            topics = topics,
            // A few misses in a long session are not a struggle
            hardToday = missedToday.filter { (topic, missed) -> missed >= 3 && missed * 5 >= today.getValue(topic).size * 2 }.keys,
            confusedFlags = flags.mapValues { (_, inTopic) -> inTopic.count { it.category == FlagCategory.CONFUSED } }
        )
    }

    private fun summary(progress: Progress, plan: StudyPlan): String {
        val right = progress.topics.sumOf { it.correct }
        val lines = mutableListOf(
            "Overall: ${count(right)} of ${progress.questionsAnswered} right",
            "Study streak in days: ${progress.streak}"
        )
        plan.daysToExam?.takeIf { it > 0 }?.let { lines.add("Days until the exam: $it") }
        return lines.joinToString("\n")
    }

    private fun categories(
        topics: Map<String, TopicRecord>,
        answers: List<AnsweredQuestion>,
        progress: Progress,
        zone: ZoneId
    ): String {
        val lastAnswered = answers.groupBy { it.topic }
            .mapValues { (_, inTopic) -> inTopic.maxOf { it.answeredAt } }
        val lines = PRACTICE_CATEGORIES.map { topic ->
            val record = topics[topic] ?: return@map "- $topic: not practiced yet"
            val last = lastAnswered[topic]?.let {
                // A client's clock can put an answer in the future
                val days = ChronoUnit.DAYS.between(it.atZone(zone).toLocalDate(), progress.today)
                when {
                    days <= 0 -> ", last practiced today"
                    days == 1L -> ", last practiced 1 day ago"
                    else -> ", last practiced $days days ago"
                }
            }.orEmpty()
            "- $topic: ${count(record.correct)} of ${record.total} right$last"
        }
        return (listOf("By Client Needs category:") + lines).joinToString("\n")
    }

    private fun needsWork(correct: Double, total: Int) =
        total >= MIN_ANSWERS && (correct * 100 / total).roundToInt() < WEAK_BELOW

    private fun weakTopics(topics: Map<String, TopicRecord>): List<String> = topics.entries
        .filter { needsWork(it.value.correct, it.value.total) }
        .sortedBy { it.value.correct / it.value.total }
        .take(MAX_WEAK_TOPICS)
        .map { it.key }

    private fun weakTopicsLine(topics: Map<String, TopicRecord>, weak: List<String>): String {
        val named = weak.joinToString("; ") {
            val record = topics.getValue(it)
            "$it (${count(record.correct)} of ${record.total} right)"
        }
        return "Topics to work on, weakest first: " + named.ifEmpty {
            // So that Claude doesn't invent a weakness
            if (topics.values.any { it.total >= MIN_ANSWERS }) "none stand out right now"
            else "none can be named, as no topic has $MIN_ANSWERS answers yet"
        }
    }

    private fun weakSteps(progress: Progress): String {
        val weak = progress.ncjmmSteps
            .filter { needsWork(it.correct, it.total) }
            .sortedBy { it.correct / it.total }
            .joinToString("; ") { step ->
                val name = step.step.split('_').joinToString(" ") { it.replaceFirstChar(Char::uppercase) }
                "$name (${count(step.correct)} of ${step.total} right)"
            }
        return "Clinical judgment steps to work on: " + weak.ifEmpty {
            if (progress.ncjmmSteps.any { it.total >= MIN_ANSWERS }) "none stand out right now"
            else "none can be named, as no step has $MIN_ANSWERS answers yet"
        }
    }

    private fun todaysPlan(plan: StudyPlan): String {
        if (plan.items.isEmpty()) {
            return "Today's study plan: nothing left, ${plan.answeredToday} questions answered today"
        }
        val lines = plan.items.map { item ->
            val focus = item.focusAreas.joinToString(", ") {
                "${it.name.replace(Regex("""\s+"""), " ")} (${count(it.correct)} of ${it.answered} right)"
            }
            "- ${item.topic}: ${item.questionCount} questions" + if (focus.isEmpty()) "" else "; focus on $focus"
        }
        return (listOf("Today's study plan:") + lines).joinToString("\n")
    }
}
