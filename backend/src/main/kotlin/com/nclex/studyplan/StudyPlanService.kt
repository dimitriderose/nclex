package com.nclex.studyplan

import com.nclex.audit.AuditLogger
import com.nclex.exception.ValidationException
import com.nclex.model.UserStats
import com.nclex.repository.QuestionAttemptRepository
import com.nclex.repository.UserStatsRepository
import org.springframework.data.domain.PageRequest
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

@Service
class StudyPlanService(
    private val userStatsRepository: UserStatsRepository,
    private val questionAttemptRepository: QuestionAttemptRepository,
    private val generator: StudyPlanGenerator,
    private val drugClassMatcher: DrugClassMatcher,
    private val auditLogger: AuditLogger
) {
    companion object {
        val STUDY_MINUTES = setOf(15, 30, 60, 90)
        private const val MAX_ATTEMPTS = 1000
    }

    @Transactional(readOnly = true)
    fun getPlan(userId: UUID, zone: ZoneId, now: Instant = Instant.now()): StudyPlan =
        buildPlan(userStatsRepository.findByUserId(userId) ?: UserStats(userId = userId), zone, now)

    @Transactional
    fun updatePreferences(
        userId: UUID,
        examDate: LocalDate?,
        dailyStudyMinutes: Int,
        zone: ZoneId,
        now: Instant = Instant.now()
    ): StudyPlan {
        if (dailyStudyMinutes !in STUDY_MINUTES) {
            throw ValidationException("Daily study time must be 15, 30, 60 or 90 minutes")
        }
        val stats = userStatsRepository.findByUserId(userId) ?: UserStats(userId = userId)
        // A saved date that has since passed may be sent back when only the study time changes.
        if (examDate != null && examDate != stats.examDate && examDate < now.atZone(zone).toLocalDate()) {
            throw ValidationException("Exam date can't be in the past")
        }

        stats.examDate = examDate
        stats.dailyStudyMinutes = dailyStudyMinutes
        stats.updatedAt = now
        val saved = userStatsRepository.save(stats)

        auditLogger.log(eventType = "STUDY_PREFERENCES_UPDATED", userId = userId)
        return buildPlan(saved, zone, now)
    }

    /**
     * Practice answers come from the history on user_stats, which has every one of them. Exam
     * answers never reach that history, so they come from question_attempts. Practice rows there
     * repeat the history, and are only used for the drug named in the question.
     */
    private fun buildPlan(stats: UserStats, zone: ZoneId, now: Instant): StudyPlan {
        val attempts = questionAttemptRepository.findRecentWithQuestion(stats.userId, PageRequest.of(0, MAX_ATTEMPTS))
        val examAnswers = attempts
            .filter { it.source == "exam" }
            .map { AnsweredQuestion(it.topic, it.correct, it.attemptedAt, it.ncjmmStep) }
        val drugClassAnswers = attempts
            .filter { StudyPlanGenerator.practiceName(it.topic) == StudyPlanGenerator.PHARMACOLOGY }
            .mapNotNull { attempt -> drugClassMatcher.classOf(attempt.stem)?.let { DrugClassAnswer(it, attempt.correct) } }

        return generator.generate(
            answers = stats.history.mapNotNull(::toAnswer) + examAnswers,
            drugClassAnswers = drugClassAnswers,
            examDate = stats.examDate,
            dailyStudyMinutes = stats.dailyStudyMinutes,
            now = now,
            zone = zone
        )
    }

    /** History is free-form JSON sent by the client, so entries that don't fit are skipped. */
    private fun toAnswer(entry: Map<String, Any?>): AnsweredQuestion? {
        val topic = entry["topic"] as? String ?: return null
        val correct = entry["correct"] as? Boolean ?: return null
        val answeredAt = runCatching { Instant.parse(entry["timestamp"] as String) }.getOrNull() ?: return null
        return AnsweredQuestion(topic, correct, answeredAt, entry["ncjmmStep"] as? String)
    }
}
