package com.nclex.account

import com.nclex.exception.NotFoundException
import com.nclex.model.AuditLog
import com.nclex.model.ExamSession
import com.nclex.passkey.PasskeyService
import com.nclex.repository.AuditLogRepository
import com.nclex.repository.BookmarkRepository
import com.nclex.repository.ExamSessionRepository
import com.nclex.repository.FlaggedQuestionRepository
import com.nclex.repository.GeneratedQuestionRepository
import com.nclex.repository.HighlightRepository
import com.nclex.repository.NgnResultRepository
import com.nclex.repository.QuestionAttemptRepository
import com.nclex.repository.QuestionReportRepository
import com.nclex.repository.ReadinessSnapshotRepository
import com.nclex.repository.ReadingPositionRepository
import com.nclex.repository.UserRepository
import com.nclex.repository.UserStatsRepository
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.util.UUID

/** Gathers everything held about one student, apart from secrets and what belongs to an admin. */
@Service
class DataExportService(
    private val userRepository: UserRepository,
    private val userStatsRepository: UserStatsRepository,
    private val readinessSnapshotRepository: ReadinessSnapshotRepository,
    private val questionAttemptRepository: QuestionAttemptRepository,
    private val generatedQuestionRepository: GeneratedQuestionRepository,
    private val examSessionRepository: ExamSessionRepository,
    private val ngnResultRepository: NgnResultRepository,
    private val flaggedQuestionRepository: FlaggedQuestionRepository,
    private val readingPositionRepository: ReadingPositionRepository,
    private val bookmarkRepository: BookmarkRepository,
    private val highlightRepository: HighlightRepository,
    private val questionReportRepository: QuestionReportRepository,
    private val passkeyService: PasskeyService,
    private val auditLogRepository: AuditLogRepository
) {

    @Transactional(readOnly = true)
    fun export(userId: UUID): DataExport {
        val user = userRepository.findById(userId).orElseThrow { NotFoundException("User not found") }
        val stats = userStatsRepository.findByUserId(userId)

        return DataExport(
            exportedAt = Instant.now(),
            account = ExportedAccount(
                user.id, user.email, user.displayName, user.role, user.mustChangePassword,
                user.createdAt, user.updatedAt, user.approvedAt, user.twoFactorAt, user.totpEnabledAt,
                user.deletionRequestedAt, user.deletionScheduledAt
            ),
            settings = ExportedSettings(
                user.questionMode, stats?.examDate, stats?.dailyStudyMinutes, user.privacyNoticeDate
            ),
            stats = stats?.let {
                ExportedStats(
                    it.streak, it.readinessScore, it.lastActiveAt, it.topicScores, it.ncjmmScores,
                    it.history, it.createdAt, it.updatedAt
                )
            },
            readinessSnapshots = readinessSnapshotRepository.findByUserIdOrderBySnapshotDateDesc(userId).map {
                ExportedSnapshot(
                    it.snapshotDate, it.readinessScore, it.readinessBand, it.topicBreakdown,
                    it.ncjmmBreakdown, it.questionsAnswered, it.createdAt
                )
            },
            questionAttempts = attempts(userId),
            exams = examSessionRepository.findByUserIdOrderByCreatedAtDesc(userId).map(::exam),
            caseStudyResults = ngnResultRepository.findByUserId(userId).map {
                ExportedCaseResult(
                    it.caseId, it.questionId, it.topic, it.category, it.ncjmmStep,
                    it.score, it.maxScore, it.answeredAt
                )
            },
            flagsAndFlashcards = flaggedQuestionRepository.findByUserId(userId).map {
                ExportedFlag(
                    it.category.name, it.topic, it.questionId, it.question, it.notes, it.nextReviewDate,
                    it.easinessFactor, it.repetitionCount, it.intervalDays, it.lastReviewedAt,
                    it.createdAt, it.updatedAt
                )
            },
            readingPositions = readingPositionRepository.findByUserId(userId).map {
                ExportedReadingPosition(it.contentKey, it.position, it.createdAt, it.updatedAt)
            },
            bookmarks = bookmarkRepository.findByUserIdAndDeletedAtIsNull(userId).map {
                ExportedBookmark(it.contentKey, it.page, it.label, it.createdAt, it.updatedAt)
            },
            highlights = highlightRepository.findByUserIdAndDeletedAtIsNull(userId).map {
                ExportedHighlight(
                    it.contentKey, it.color, it.text, it.note, it.startXpath, it.startOffset,
                    it.endXpath, it.endOffset, it.createdAt, it.updatedAt
                )
            },
            questionReports = questionReportRepository.findByUserId(userId).map {
                ExportedReport(
                    it.questionTopic, it.questionData, it.reportReason, it.userNotes,
                    it.status.name, it.createdAt, it.reviewedAt
                )
            },
            passkeys = passkeyService.list(userId).map { ExportedPasskey(it.label, it.createdAt, it.lastUsedAt) },
            activityLog = auditLogRepository.findByUserIdOrderByCreatedAtDesc(userId).map(::activity)
        )
    }

    private fun attempts(userId: UUID): List<ExportedAttempt> {
        val attempts = questionAttemptRepository.findByUserIdOrderByAttemptedAt(userId)
        val questions = attempts.map { it.questionId }.distinct()
            .chunked(1000) // a query takes only so many parameters
            .flatMap { generatedQuestionRepository.findAllById(it) }
            .associateBy { it.id }
        return attempts.map {
            val question = questions[it.questionId]
            ExportedAttempt(it.questionId, question?.topic, question?.stem, it.correct, it.credit, it.source, it.attemptedAt)
        }
    }

    private fun exam(session: ExamSession) = ExportedExam(
        session.id, session.status.name, session.questionCount, session.totalQuestions, session.score,
        session.currentDifficulty, session.currentQuestionId, session.topicBreakdown, session.timeLimitMinutes,
        session.elapsedSeconds, session.startedAt, session.completedAt, session.updatedAt,
        session.questionHistory.map {
            ExportedExamAnswer(
                it["questionId"],
                // Older exams saved a single answer.
                it["selectedAnswers"] ?: it["selectedAnswer"],
                it["correct"], it["credit"], it["difficulty"], it["ncjmmStep"], it["timeSpentSeconds"], it["timestamp"]
            )
        }
    )

    private fun activity(row: AuditLog): ExportedActivity {
        // The mark stands in for the actor of an administrator whose account has since been deleted.
        val byAdministrator = row.eventType.startsWith("ADMIN_") ||
            row.metadata["byAdministrator"] == true ||
            (row.actorId != null && row.actorId != row.userId)
        return ExportedActivity(
            row.eventType,
            row.createdAt,
            byAdministrator,
            row.ipAddress.takeUnless { byAdministrator },
            details(row).takeUnless { byAdministrator }
        )
    }

    // An unexpected error's text can quote a database value, such as a passkey's credential id.
    private fun details(row: AuditLog): Map<String, Any> =
        if (row.eventType == "ERROR") row.metadata - "message" else row.metadata
}
