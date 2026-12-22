package com.nclex.repository

import com.nclex.model.UserStats
import jakarta.persistence.LockModeType
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Lock
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import java.time.Instant
import java.util.UUID

interface UserStatsRepository : JpaRepository<UserStats, UUID> {
    fun findByUserId(userId: UUID): UserStats?

    /**
     * For every read-modify-save: saving rewrites the whole row, so an unlocked copy loses other
     * writes. Must be the first load in the transaction, or Hibernate keeps the copy it has.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT us FROM UserStats us WHERE us.userId = :userId")
    fun findByUserIdForUpdate(userId: UUID): UserStats?

    fun findByUserIdIn(userIds: List<UUID>): List<UserStats>

    fun countByLastActiveAtAfter(after: Instant): Long

    @Query("SELECT AVG(us.readinessScore) FROM UserStats us WHERE us.readinessScore > 0")
    fun averageReadinessScore(): Double?

    @Query("SELECT us.userId FROM UserStats us WHERE us.lastActiveAt > :since")
    fun findActiveUserIdsSince(since: Instant): List<UUID>

    @Modifying
    @Query("DELETE FROM UserStats us WHERE us.userId = :userId")
    fun deleteByUserId(userId: UUID)
}
