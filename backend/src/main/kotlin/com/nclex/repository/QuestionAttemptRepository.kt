package com.nclex.repository

import com.nclex.model.QuestionAttempt
import org.springframework.data.domain.Pageable
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Query
import java.time.Instant
import java.util.UUID

/** One attempt joined to the bank question it was made on. */
interface AttemptedQuestion {
    val topic: String
    val subtopic: String?
    val ncjmmStep: String?
    val questionType: String
    val stem: String
    val correct: Boolean
    val credit: Double
    val source: String
    val attemptedAt: Instant
}

interface QuestionAttemptRepository : JpaRepository<QuestionAttempt, UUID> {
    fun countByAttemptedAtGreaterThanEqual(since: Instant): Long

    fun findByUserIdAndQuestionId(userId: UUID, questionId: UUID): List<QuestionAttempt>

    fun findByUserIdOrderByAttemptedAt(userId: UUID): List<QuestionAttempt>

    fun findFirstByUserIdAndQuestionIdAndAttemptedAt(userId: UUID, questionId: UUID, attemptedAt: Instant): QuestionAttempt?

    @Query(
        """
        SELECT q.topic AS topic, q.subtopic AS subtopic, q.ncjmmStep AS ncjmmStep, q.questionType AS questionType,
               q.stem AS stem,
               a.correct AS correct, a.credit AS credit, a.source AS source, a.attemptedAt AS attemptedAt
        FROM QuestionAttempt a JOIN GeneratedQuestion q ON q.id = a.questionId
        WHERE a.userId = :userId
        ORDER BY a.attemptedAt DESC
        """
    )
    fun findRecentWithQuestion(userId: UUID, pageable: Pageable): List<AttemptedQuestion>

    /** Every exam answer, however much practice came after it. */
    @Query(
        """
        SELECT q.topic AS topic, q.subtopic AS subtopic, q.ncjmmStep AS ncjmmStep, q.questionType AS questionType,
               q.stem AS stem,
               a.correct AS correct, a.credit AS credit, a.source AS source, a.attemptedAt AS attemptedAt
        FROM QuestionAttempt a JOIN GeneratedQuestion q ON q.id = a.questionId
        WHERE a.userId = :userId AND a.source = 'exam'
        """
    )
    fun findExamWithQuestion(userId: UUID): List<AttemptedQuestion>
}
