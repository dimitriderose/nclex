package com.nclex.repository

import com.nclex.model.RecoveryCode
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import java.util.UUID

/** Writes are made with the owner's user row locked, so a code cannot be used twice. */
interface RecoveryCodeRepository : JpaRepository<RecoveryCode, UUID> {
    fun findByUserIdAndUsedAtIsNull(userId: UUID): List<RecoveryCode>
    fun countByUserIdAndUsedAtIsNull(userId: UUID): Long

    @Modifying
    @Query("DELETE FROM RecoveryCode c WHERE c.userId = :userId")
    fun deleteByUserId(userId: UUID)
}
