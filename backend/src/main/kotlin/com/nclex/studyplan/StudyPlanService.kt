package com.nclex.studyplan

import com.nclex.audit.AuditLogger
import com.nclex.exception.ValidationException
import com.nclex.model.UserStats
import com.nclex.repository.AttemptedQuestion
import com.nclex.repository.UserStatsRepository
import com.nclex.stats.StudentAnswersLoader
import com.nclex.stats.practiceTopicName
import com.nclex.textbook.TextbookChapter
import com.nclex.textbook.TextbookService
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

@Service
class StudyPlanService(
    private val userStatsRepository: UserStatsRepository,
    private val studentAnswersLoader: StudentAnswersLoader,
    private val generator: StudyPlanGenerator,
    private val drugClassMatcher: DrugClassMatcher,
    private val auditLogger: AuditLogger,
    private val textbookService: TextbookService
) {
    companion object {
        val STUDY_MINUTES = setOf(15, 30, 60, 90)
        private const val PHARMACOLOGY = "Pharmacological Therapies"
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
        val stats = userStatsRepository.findByUserIdForUpdate(userId) ?: UserStats(userId = userId)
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

    private fun buildPlan(stats: UserStats, zone: ZoneId, now: Instant): StudyPlan {
        val answers = studentAnswersLoader.load(stats)
        val plan = generator.generate(
            answers = answers.all,
            focusAnswers = answers.attempts.mapNotNull(::toFocusAnswer),
            examDate = stats.examDate,
            dailyStudyMinutes = stats.dailyStudyMinutes,
            now = now,
            zone = zone
        )
        return plan.copy(items = plan.items.map { it.copy(reading = readingFor(it)) })
    }

    /** For the weakest area that the books cover, or else for the topic as a whole. */
    private fun readingFor(item: PlanItem): TextbookChapter? =
        item.focusAreas.firstNotNullOfOrNull {
            textbookService.findChapters(topic = item.topic, subtopic = it.name, limit = 1).firstOrNull()
        } ?: textbookService.overview(item.topic).firstOrNull()

    /** Questions saved before sub-topics were kept fall back to the drug named in a pharmacology stem. */
    private fun toFocusAnswer(attempt: AttemptedQuestion): FocusAnswer? {
        val topic = practiceTopicName(attempt.topic)
        val area = attempt.subtopic
            ?: drugClassMatcher.classOf(attempt.stem).takeIf { topic == PHARMACOLOGY }
            ?: return null
        return FocusAnswer(topic, area, attempt.correct)
    }
}
