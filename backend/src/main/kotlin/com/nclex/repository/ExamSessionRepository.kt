package com.nclex.repository

import com.nclex.model.ExamSession
import com.nclex.model.ExamStatus
import jakarta.persistence.LockModeType
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Lock
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.util.UUID

interface ExamSessionRepository : JpaRepository<ExamSession, UUID> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT s FROM ExamSession s WHERE s.id = :id")
    fun findByIdForUpdate(id: UUID): ExamSession?

    // A list: two starts made at once can leave two rows with the same status.
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT s FROM ExamSession s WHERE s.userId = :userId AND s.status = :status")
    fun findAllByUserIdAndStatusForUpdate(userId: UUID, status: ExamStatus): List<ExamSession>

    fun findFirstByUserIdAndStatusOrderByCreatedAtDesc(userId: UUID, status: ExamStatus): ExamSession?

    /**
     * Records [questionId] as the question the exam is waiting on, unless another request has
     * recorded one or the exam has moved on since it was chosen. Returns the rows updated.
     */
    @Modifying(clearAutomatically = true)
    @Transactional
    @Query(
        """
        UPDATE ExamSession s SET s.currentQuestionId = :questionId, s.updatedAt = :now
        WHERE s.id = :id AND s.status = com.nclex.model.ExamStatus.IN_PROGRESS
          AND s.currentQuestionId IS NULL AND s.totalQuestions = :totalQuestions
        """
    )
    fun recordCurrentQuestion(id: UUID, questionId: UUID, totalQuestions: Int, now: Instant): Int

    /** Drops [questionId] as the awaited question, if it still is. */
    @Modifying(clearAutomatically = true)
    @Transactional
    @Query(
        """
        UPDATE ExamSession s SET s.currentQuestionId = NULL, s.updatedAt = :now
        WHERE s.id = :id AND s.currentQuestionId = :questionId
        """
    )
    fun clearCurrentQuestion(id: UUID, questionId: UUID, now: Instant): Int

    fun findByUserIdOrderByCreatedAtDesc(userId: UUID): List<ExamSession>
    fun countByUserId(userId: UUID): Long
}
