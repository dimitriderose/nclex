package com.nclex.repository

import com.nclex.model.QuestionReport
import com.nclex.model.ReportStatus
import org.springframework.data.domain.Page
import org.springframework.data.domain.Pageable
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import org.springframework.data.repository.query.Param
import java.time.Instant
import java.util.UUID

interface QuestionReportRepository : JpaRepository<QuestionReport, UUID> {
    /**
     * Ids of the reports with [status], most-reported first. matchingReports is the number of distinct
     * users with an open report for the same reason on the same question (stem + scenario).
     * A null [reason] or [topic] matches any, and part of a topic is enough; the filters don't narrow what matchingReports counts.
     * [pageable] must be unsorted: the order is fixed by the query.
     */
    @Query(
        value = """
            WITH open_matches AS (
                SELECT question_data->>'stem' AS stem,
                       question_data->>'scenario' AS scenario,
                       report_reason,
                       COUNT(DISTINCT user_id) AS students
                FROM question_reports
                WHERE status IN ('PENDING', 'REVIEWED')
                GROUP BY 1, 2, 3
            )
            SELECT r.id AS "id", COALESCE(m.students, 0) AS "matchingReports"
            FROM question_reports r
            LEFT JOIN open_matches m
              ON m.stem = r.question_data->>'stem'
             AND m.scenario IS NOT DISTINCT FROM r.question_data->>'scenario'
             AND m.report_reason = r.report_reason
            WHERE r.status = :status
              AND (CAST(:reason AS text) IS NULL OR r.report_reason = CAST(:reason AS text))
              AND (CAST(:topic AS text) IS NULL OR strpos(lower(r.question_topic), lower(CAST(:topic AS text))) > 0)
              AND r.created_at >= :createdFrom AND r.created_at < :createdBefore
            ORDER BY "matchingReports" DESC, r.created_at DESC, r.id
        """,
        countQuery = """
            SELECT COUNT(*) FROM question_reports r
            WHERE r.status = :status
              AND (CAST(:reason AS text) IS NULL OR r.report_reason = CAST(:reason AS text))
              AND (CAST(:topic AS text) IS NULL OR strpos(lower(r.question_topic), lower(CAST(:topic AS text))) > 0)
              AND r.created_at >= :createdFrom AND r.created_at < :createdBefore
        """,
        nativeQuery = true
    )
    fun findRankedByStatus(
        @Param("status") status: String,
        @Param("reason") reason: String?,
        @Param("topic") topic: String?,
        @Param("createdFrom") createdFrom: Instant,
        @Param("createdBefore") createdBefore: Instant,
        pageable: Pageable
    ): Page<RankedReport>

    /**
     * The newest PENDING report by [userId] with the same reason, notes, and question stem and scenario
     * as [questionData] (a JSON object), or null. Null notes and scenario match only null.
     */
    @Query(
        value = """
            SELECT *
            FROM question_reports
            WHERE user_id = :userId
              AND status = 'PENDING'
              AND report_reason = :reportReason
              AND user_notes IS NOT DISTINCT FROM CAST(:userNotes AS text)
              AND question_data->>'stem' = CAST(:questionData AS jsonb)->>'stem'
              AND question_data->>'scenario' IS NOT DISTINCT FROM CAST(:questionData AS jsonb)->>'scenario'
            ORDER BY created_at DESC
            LIMIT 1
        """,
        nativeQuery = true
    )
    fun findPendingDuplicate(
        @Param("userId") userId: UUID,
        @Param("reportReason") reportReason: String,
        @Param("userNotes") userNotes: String?,
        @Param("questionData") questionData: String
    ): QuestionReport?

    /** matchingReports, as above, for one report. */
    @Query(
        value = """
            SELECT COUNT(DISTINCT m.user_id)
            FROM question_reports r
            JOIN question_reports m
              ON m.question_data->>'stem' = r.question_data->>'stem'
             AND m.question_data->>'scenario' IS NOT DISTINCT FROM r.question_data->>'scenario'
             AND m.report_reason = r.report_reason
            WHERE r.id = :id AND m.status IN ('PENDING', 'REVIEWED')
        """,
        nativeQuery = true
    )
    fun countMatching(@Param("id") id: UUID): Long

    /**
     * Marks report [id], and every open report on the same bank question, FIXED.
     * [reviewNotes] goes on [id] only.
     */
    @Modifying(clearAutomatically = true)
    @Query(
        value = """
            UPDATE question_reports
            SET status = 'FIXED', reviewed_at = :now, updated_at = :now,
                review_notes = CASE WHEN id = :id THEN COALESCE(CAST(:reviewNotes AS text), review_notes)
                                    ELSE review_notes END
            WHERE id = :id OR (status IN ('PENDING', 'REVIEWED') AND question_data->>'id' = :questionId)
        """,
        nativeQuery = true
    )
    fun fixForQuestion(
        @Param("id") id: UUID,
        @Param("questionId") questionId: String,
        @Param("reviewNotes") reviewNotes: String?,
        @Param("now") now: Instant
    ): Int

    /** As [fixForQuestion], for a built-in case. */
    @Modifying(clearAutomatically = true)
    @Query(
        value = """
            UPDATE question_reports
            SET status = 'FIXED', reviewed_at = :now, updated_at = :now,
                review_notes = CASE WHEN id = :id THEN COALESCE(CAST(:reviewNotes AS text), review_notes)
                                    ELSE review_notes END
            WHERE id = :id OR (status IN ('PENDING', 'REVIEWED')
                AND question_data->>'caseTitle' = :caseTitle AND question_data->>'id' IN (:questionIds))
        """,
        nativeQuery = true
    )
    fun fixForCase(
        @Param("id") id: UUID,
        @Param("caseTitle") caseTitle: String,
        @Param("questionIds") questionIds: Collection<String>,
        @Param("reviewNotes") reviewNotes: String?,
        @Param("now") now: Instant
    ): Int

    /** Reopens the reports closed by the pull made at [pulledAt], or since. */
    @Modifying(clearAutomatically = true)
    @Query(
        value = """
            UPDATE question_reports SET status = 'REVIEWED', updated_at = :now
            WHERE status = 'FIXED' AND reviewed_at >= :pulledAt AND question_data->>'id' = :questionId
        """,
        nativeQuery = true
    )
    fun reopenForQuestion(
        @Param("questionId") questionId: String,
        @Param("pulledAt") pulledAt: Instant,
        @Param("now") now: Instant
    ): Int

    /** As [reopenForQuestion], for a built-in case. */
    @Modifying(clearAutomatically = true)
    @Query(
        value = """
            UPDATE question_reports SET status = 'REVIEWED', updated_at = :now
            WHERE status = 'FIXED' AND reviewed_at >= :pulledAt
              AND question_data->>'caseTitle' = :caseTitle AND question_data->>'id' IN (:questionIds)
        """,
        nativeQuery = true
    )
    fun reopenForCase(
        @Param("caseTitle") caseTitle: String,
        @Param("questionIds") questionIds: Collection<String>,
        @Param("pulledAt") pulledAt: Instant,
        @Param("now") now: Instant
    ): Int

    fun findByUserId(userId: UUID): List<QuestionReport>
    fun countByStatus(status: ReportStatus): Long
}

interface RankedReport {
    val id: UUID
    val matchingReports: Long
}
