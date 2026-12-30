package com.nclex.stats

import com.nclex.model.UserStats
import com.nclex.question.QuestionGenerationService
import com.nclex.repository.AttemptedQuestion
import com.nclex.repository.NgnResultRepository
import com.nclex.repository.QuestionAttemptRepository
import org.springframework.data.domain.PageRequest
import org.springframework.stereotype.Component
import java.time.Instant

data class AnsweredQuestion(
    val topic: String,
    /** 1 for right, 0 for wrong; a case question can earn part of a mark. */
    val credit: Double,
    val answeredAt: Instant,
    val ncjmmStep: String? = null,
    /** One of the practice types or [CASE_TYPE]; null when it was not recorded. */
    val questionType: String? = null
)

const val CASE_TYPE = "ngn"

private const val PRACTICE_PHARMACOLOGY = "Pharmacological Therapies"
private const val EXAM_PHARMACOLOGY = "Pharmacological and Parenteral Therapies"

/**
 * Practice stores the pharmacology category under a shorter name than the exam and the NCLEX
 * test plan do. This gives the short name for both.
 */
fun practiceTopicName(topic: String): String =
    if (topic == EXAM_PHARMACOLOGY) PRACTICE_PHARMACOLOGY else topic

/**
 * Case studies are filed under a condition, not a Client Needs category. This gives the
 * category a case topic counts toward, for a result that did not come with one.
 */
fun caseTopicName(topic: String): String = when (topic.lowercase()) {
    "maternal health" -> "Health Promotion and Maintenance"
    "postoperative care" -> "Reduction of Risk Potential"
    "alcohol withdrawal" -> "Psychosocial Integrity"
    "tuberculosis" -> "Safety and Infection Control"
    else -> "Physiological Adaptation"
}

/** Every name the category is stored under. */
fun topicNames(topic: String): List<String> =
    if (practiceTopicName(topic) == PRACTICE_PHARMACOLOGY) listOf(PRACTICE_PHARMACOLOGY, EXAM_PHARMACOLOGY)
    else listOf(topic)

/** Everything a student has answered in [all]; [attempts] is only the newest, newest first. */
class StudentAnswers(val all: List<AnsweredQuestion>, val attempts: List<AttemptedQuestion>)

/**
 * Practice answers come from the history on user_stats, which has every one of them. Exam
 * answers never reach that history, so they come from question_attempts. Practice rows there
 * repeat the history, and are only useful for what they say about the question itself.
 * Case study answers come from ngn_results.
 */
@Component
class StudentAnswersLoader(
    private val questionAttemptRepository: QuestionAttemptRepository,
    private val ngnResultRepository: NgnResultRepository
) {

    private companion object {
        const val MAX_ATTEMPTS = 1000
    }

    fun load(stats: UserStats): StudentAnswers {
        val attempts = questionAttemptRepository.findRecentWithQuestion(stats.userId, PageRequest.of(0, MAX_ATTEMPTS))
        val examAnswers = questionAttemptRepository.findExamWithQuestion(stats.userId)
            .map {
                AnsweredQuestion(
                    practiceTopicName(it.topic), credit(it.correct), it.attemptedAt, it.ncjmmStep,
                    knownType(it.questionType)
                )
            }
        val caseAnswers = ngnResultRepository.findByUserId(stats.userId).map {
            val topic = it.category?.let(::practiceTopicName) ?: caseTopicName(it.topic)
            AnsweredQuestion(topic, it.score.toDouble() / it.maxScore, it.answeredAt, it.ncjmmStep, CASE_TYPE)
        }
        return StudentAnswers(stats.history.mapNotNull(::toAnswer) + examAnswers + caseAnswers, attempts)
    }

    private fun credit(correct: Boolean) = if (correct) 1.0 else 0.0

    /** History is free-form JSON sent by the client, so entries that don't fit are skipped. */
    private fun toAnswer(entry: Map<String, Any?>): AnsweredQuestion? {
        val topic = entry["topic"] as? String ?: return null
        val correct = entry["correct"] as? Boolean ?: return null
        val answeredAt = runCatching { Instant.parse(entry["timestamp"] as String) }.getOrNull() ?: return null
        return AnsweredQuestion(
            practiceTopicName(topic), credit(correct), answeredAt, entry["ncjmmStep"] as? String,
            knownType(entry["questionType"] as? String)
        )
    }

    private fun knownType(type: String?) = type?.takeIf { it in QuestionGenerationService.QUESTION_TYPES }
}
