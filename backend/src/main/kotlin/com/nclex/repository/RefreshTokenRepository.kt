package com.nclex.repository

import com.nclex.model.RefreshToken
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import java.time.Instant
import java.util.UUID

interface RefreshTokenRepository : JpaRepository<RefreshToken, UUID> {
    fun findByToken(token: String): RefreshToken?

    // Returns only the user id so the row is not cached before the user is locked.
    @Query("SELECT rt.userId FROM RefreshToken rt WHERE rt.token = :token")
    fun findUserIdByToken(token: String): UUID?

    // Bulk deletes: a derived delete fails if a concurrent request already removed a row it loaded.
    @Modifying
    @Query("DELETE FROM RefreshToken rt WHERE rt.userId = :userId")
    fun deleteByUserId(userId: UUID)

    @Modifying
    @Query("DELETE FROM RefreshToken rt WHERE rt.token = :token")
    fun deleteByToken(token: String)

    @Modifying
    @Query(
        "DELETE FROM RefreshToken rt WHERE rt.userId = :userId " +
            "AND (rt.expiresAt < :now OR rt.replacedAt < :replacedBefore)"
    )
    fun deleteStale(userId: UUID, now: Instant, replacedBefore: Instant)

    @Modifying
    @Query("DELETE FROM RefreshToken rt WHERE rt.expiresAt < :now")
    fun deleteExpired(now: Instant = Instant.now())
}
