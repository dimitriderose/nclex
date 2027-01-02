package com.nclex.repository

import com.nclex.model.FlagCategory
import com.nclex.model.FlaggedQuestion
import jakarta.persistence.LockModeType
import org.springframework.data.domain.Page
import org.springframework.data.domain.Pageable
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Lock
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import java.util.UUID

// The review queue shows copies of bank questions and cards made from rationales, so anything
// pulled or withdrawn has to be left out here.
private const val NOT_PULLED =
    "NOT EXISTS (SELECT 1 FROM GeneratedQuestion q WHERE q.id = f.questionId AND q.pulledAt IS NOT NULL) " +
        "AND NOT EXISTS (SELECT 1 FROM WithdrawnRationale w WHERE w.rationaleHash = f.rationaleHash)"

interface FlaggedQuestionRepository : JpaRepository<FlaggedQuestion, UUID> {
    /**
     * For saving a review, which is refused when older than the one stored: a grade and the change
     * to it can arrive together, and each must see what the other saved. Must be the first load in
     * the transaction.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT f FROM FlaggedQuestion f WHERE f.id = :id")
    fun findByIdForUpdate(id: UUID): FlaggedQuestion?

    fun findByUserId(userId: UUID): List<FlaggedQuestion>
    @Query("SELECT f FROM FlaggedQuestion f WHERE f.userId = :userId AND $NOT_PULLED")
    fun findByUserId(userId: UUID, pageable: Pageable): Page<FlaggedQuestion>
    fun findByUserIdAndCategory(userId: UUID, category: FlagCategory): List<FlaggedQuestion>
    @Query("SELECT f FROM FlaggedQuestion f WHERE f.userId = :userId AND f.category = :category AND $NOT_PULLED")
    fun findByUserIdAndCategory(userId: UUID, category: FlagCategory, pageable: Pageable): Page<FlaggedQuestion>
    @Query("SELECT f FROM FlaggedQuestion f WHERE f.userId = :userId AND f.category IN :categories AND $NOT_PULLED")
    fun findByUserIdAndCategoryIn(userId: UUID, categories: Collection<FlagCategory>): List<FlaggedQuestion>
    fun findByUserIdAndTopic(userId: UUID, topic: String): List<FlaggedQuestion>
    @Query("SELECT f FROM FlaggedQuestion f WHERE f.userId = :userId AND f.topic = :topic AND $NOT_PULLED")
    fun findByUserIdAndTopic(userId: UUID, topic: String, pageable: Pageable): Page<FlaggedQuestion>

    /**
     * Existence check used by the auto-flag-on-wrong-answer path (Phase 4): avoids creating
     * a duplicate WRONG flag for a question the user has already gotten wrong before — one
     * flag per (user, question, category) is enough to surface it in the review queue;
     * repeated auto-creation would just spam the queue with redundant rows for a question
     * the user keeps missing (which SM-2 already tracks via repetitionCount/easinessFactor).
     */
    fun existsByUserIdAndQuestionIdAndCategory(userId: UUID, questionId: UUID, category: FlagCategory): Boolean

    /** Which of [questionIds] the user already has a flag of [category] on. */
    @Query(
        "SELECT f.questionId FROM FlaggedQuestion f " +
            "WHERE f.userId = :userId AND f.category = :category AND f.questionId IN :questionIds"
    )
    fun findFlaggedQuestionIds(userId: UUID, category: FlagCategory, questionIds: Collection<UUID>): List<UUID>

    fun findByUserIdAndQuestionIdAndCategoryIn(
        userId: UUID,
        questionId: UUID,
        categories: Collection<FlagCategory>
    ): FlaggedQuestion?

    fun findByUserIdAndCategoryAndRationaleHash(userId: UUID, category: FlagCategory, rationaleHash: String): FlaggedQuestion?

    /** Merges [patch], a JSON object, into students' copies of a corrected question. */
    @Modifying(clearAutomatically = true)
    @Query(
        value = """
            UPDATE flagged_questions SET question = question || CAST(:patch AS jsonb)
            WHERE question_id = :questionId
        """,
        nativeQuery = true
    )
    fun updateCopies(questionId: UUID, patch: String): Int

    @Modifying
    @Query("DELETE FROM FlaggedQuestion fq WHERE fq.id = :id AND fq.userId = :userId")
    fun deleteByIdAndUserId(id: UUID, userId: UUID): Int

    @Modifying
    @Query("DELETE FROM FlaggedQuestion fq WHERE fq.userId = :userId")
    fun deleteByUserId(userId: UUID)
}
