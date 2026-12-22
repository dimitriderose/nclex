package com.nclex.stats

import com.nclex.model.UserStats
import com.nclex.repository.AttemptedQuestion
import com.nclex.repository.QuestionAttemptRepository
import org.springframework.data.domain.PageRequest
import org.springframework.stereotype.Component
import java.time.Instant

data class AnsweredQuestion(
    val topic: String,
    val correct: Boolean,
    val answeredAt: Instant,
    val ncjmmStep: String? = null
)

/**
 * Practice stores the pharmacology category under a shorter name than the exam and the NCLEX
 * test plan do. This gives the short name for both.
 */
fun practiceTopicName(topic: String): String =
    if (topic == "Pharmacological and Parenteral Therapies") "Pharmacological Therapies" else topic

/** Everything a student has answered, in practice and in exams. */
class StudentAnswers(val all: List<AnsweredQuestion>, val attempts: List<AttemptedQuestion>)

/**
 * Practice answers come from the history on user_stats, which has every one of them. Exam
 * answers never reach that history, so they come from question_attempts. Practice rows there
 * repeat the history, and are only useful for what they say about the question itself.
 */
@Component
class StudentAnswersLoader(private val questionAttemptRepository: QuestionAttemptRepository) {

    private companion object {
        const val MAX_ATTEMPTS = 1000
    }

    fun load(stats: UserStats): StudentAnswers {
        val attempts = questionAttemptRepository.findRecentWithQuestion(stats.userId, PageRequest.of(0, MAX_ATTEMPTS))
        val examAnswers = attempts
            .filter { it.source == "exam" }
            .map { AnsweredQuestion(practiceTopicName(it.topic), it.correct, it.attemptedAt, it.ncjmmStep) }
        return StudentAnswers(stats.history.mapNotNull(::toAnswer) + examAnswers, attempts)
    }

    /** History is free-form JSON sent by the client, so entries that don't fit are skipped. */
    private fun toAnswer(entry: Map<String, Any?>): AnsweredQuestion? {
        val topic = entry["topic"] as? String ?: return null
        val correct = entry["correct"] as? Boolean ?: return null
        val answeredAt = runCatching { Instant.parse(entry["timestamp"] as String) }.getOrNull() ?: return null
        return AnsweredQuestion(practiceTopicName(topic), correct, answeredAt, entry["ncjmmStep"] as? String)
    }
}
