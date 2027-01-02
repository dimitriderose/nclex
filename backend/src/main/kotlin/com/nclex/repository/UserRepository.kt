package com.nclex.repository

import com.nclex.model.User
import com.nclex.model.UserRole
import jakarta.persistence.LockModeType
import org.springframework.data.domain.Page
import org.springframework.data.domain.Pageable
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Lock
import org.springframework.data.jpa.repository.Query
import java.time.Instant
import java.util.UUID

interface UserRepository : JpaRepository<User, UUID> {
    fun findByEmail(email: String): User?
    fun existsByEmail(email: String): Boolean

    /**
     * Users matching a lower-case LIKE [pattern] (escaped with \) and the admin's filters. Scores are
     * [minScore, maxScore), with no score counting as 0.
     */
    @Query(
        """
        SELECT u FROM User u
        WHERE LOWER(u.email) LIKE :pattern ESCAPE '\'
          AND u.role IN :roles
          AND u.createdAt >= :createdFrom AND u.createdAt < :createdBefore
          AND (SELECT COALESCE(MAX(s.readinessScore), 0.0) FROM UserStats s WHERE s.userId = u.id) >= :minScore
          AND (SELECT COALESCE(MAX(s.readinessScore), 0.0) FROM UserStats s WHERE s.userId = u.id) < :maxScore
        """
    )
    fun findFiltered(
        pattern: String,
        roles: Collection<UserRole>,
        createdFrom: Instant,
        createdBefore: Instant,
        minScore: Double,
        maxScore: Double,
        pageable: Pageable
    ): Page<User>

    fun countByCreatedAtAfter(after: Instant): Long

    fun findByApprovedAtIsNullOrderByCreatedAt(): List<User>

    // Returns only the id so the row is not cached in the persistence context before it is locked.
    @Query("SELECT u.id FROM User u WHERE u.email = :email")
    fun findIdByEmail(email: String): UUID?

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT u FROM User u WHERE u.id = :id")
    fun findByIdForUpdate(id: UUID): User?

    @Query("SELECT u.id FROM User u WHERE u.deletionScheduledAt <= :now")
    fun findIdsDueForDeletion(now: Instant): List<UUID>

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT u FROM User u WHERE u.id = :id AND u.deletionScheduledAt <= :now")
    fun findDueForDeletionForUpdate(id: UUID, now: Instant): User?
}
