package com.nclex.account

import com.nclex.model.QuestionMode
import com.nclex.model.UserRole
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

/*
 * The shape of a student's data download. Every field is named here, so that nothing new on an
 * entity, such as a secret or an admin's note, gets into the file by itself.
 */

data class DataExport(
    val exportedAt: Instant,
    val account: ExportedAccount,
    val settings: ExportedSettings,
    val stats: ExportedStats?,
    val readinessSnapshots: List<ExportedSnapshot>,
    val questionAttempts: List<ExportedAttempt>,
    val exams: List<ExportedExam>,
    val caseStudyResults: List<ExportedCaseResult>,
    val flagsAndFlashcards: List<ExportedFlag>,
    val readingPositions: List<ExportedReadingPosition>,
    val bookmarks: List<ExportedBookmark>,
    val highlights: List<ExportedHighlight>,
    val questionReports: List<ExportedReport>,
    val passkeys: List<ExportedPasskey>,
    val activityLog: List<ExportedActivity>
)

data class ExportedAccount(
    val id: UUID,
    val email: String,
    val displayName: String?,
    val role: UserRole,
    val mustChangePassword: Boolean,
    val createdAt: Instant,
    val updatedAt: Instant,
    val approvedAt: Instant?,
    val twoFactorSetUpAt: Instant?,
    val authenticatorSetUpAt: Instant?,
    val deletionRequestedAt: Instant?,
    val deletionScheduledAt: Instant?
)

data class ExportedSettings(
    val questionMode: QuestionMode,
    val examDate: LocalDate?,
    val dailyStudyMinutes: Int?,
    val privacyNoticeDate: LocalDate?
)

data class ExportedStats(
    val streak: Int,
    val readinessScore: Double,
    val lastActiveAt: Instant?,
    val topicScores: Map<String, Any>,
    val clinicalJudgmentScores: Map<String, Any>,
    val history: List<Map<String, Any>>,
    val createdAt: Instant,
    val updatedAt: Instant
)

data class ExportedSnapshot(
    val date: LocalDate,
    val readinessScore: Double,
    val readinessBand: String,
    val topicBreakdown: Map<String, Any>,
    val clinicalJudgmentBreakdown: Map<String, Any>,
    val questionsAnswered: Int,
    val createdAt: Instant
)

data class ExportedAttempt(
    val questionId: UUID,
    val topic: String?,
    val questionStem: String?,
    val correct: Boolean,
    val credit: Double,
    val source: String,
    val attemptedAt: Instant
)

data class ExportedExam(
    val id: UUID,
    val status: String,
    val chosenLength: Int?,
    val totalQuestions: Int,
    val correctCount: Double,
    val currentDifficulty: Double,
    val currentQuestionId: UUID?,
    val topicBreakdown: Map<String, Any>,
    val timeLimitMinutes: Int,
    val elapsedSeconds: Long,
    val startedAt: Instant,
    val completedAt: Instant?,
    val updatedAt: Instant,
    val answers: List<ExportedExamAnswer>
)

data class ExportedExamAnswer(
    val questionId: Any?,
    val selectedAnswers: Any?,
    val correct: Any?,
    val credit: Any?,
    val difficulty: Any?,
    val clinicalJudgmentStep: Any?,
    val timeSpentSeconds: Any?,
    val answeredAt: Any?
)

data class ExportedCaseResult(
    val caseId: String,
    val questionId: String,
    val topic: String,
    val category: String?,
    val clinicalJudgmentStep: String?,
    val score: Int,
    val maxScore: Int,
    val answeredAt: Instant
)

data class ExportedFlag(
    val category: String,
    val topic: String,
    val questionId: UUID?,
    val content: Map<String, Any>,
    val notes: String?,
    val nextReviewDate: Instant?,
    val easinessFactor: Double,
    val repetitionCount: Int,
    val intervalDays: Int,
    val lastReviewedAt: Instant?,
    val createdAt: Instant,
    val updatedAt: Instant
)

data class ExportedReadingPosition(
    val contentKey: String,
    val position: Map<String, Any>,
    val createdAt: Instant,
    val updatedAt: Instant
)

data class ExportedBookmark(
    val contentKey: String,
    val page: Int,
    val label: String?,
    val createdAt: Instant,
    val updatedAt: Instant
)

data class ExportedHighlight(
    val contentKey: String,
    val color: String,
    val text: String,
    val note: String?,
    val startXpath: String,
    val startOffset: Int,
    val endXpath: String,
    val endOffset: Int,
    val createdAt: Instant,
    val updatedAt: Instant
)

/** Without the admin's review notes. */
data class ExportedReport(
    val topic: String,
    val question: Map<String, Any>,
    val reason: String,
    val notes: String?,
    val status: String,
    val createdAt: Instant,
    val reviewedAt: Instant?
)

data class ExportedPasskey(
    val name: String,
    val createdAt: Instant,
    val lastUsedAt: Instant?
)

/** For something an administrator did, only what and when: the address and details are the admin's. */
data class ExportedActivity(
    val event: String,
    val at: Instant,
    val byAdministrator: Boolean,
    val ipAddress: String?,
    val details: Map<String, Any>?
)
