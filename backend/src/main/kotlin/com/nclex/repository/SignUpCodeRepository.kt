package com.nclex.repository

import com.nclex.model.SignUpCode
import jakarta.persistence.LockModeType
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Lock
import org.springframework.data.jpa.repository.Query

interface SignUpCodeRepository : JpaRepository<SignUpCode, Short> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT c FROM SignUpCode c WHERE c.id = 1")
    fun lock(): SignUpCode

    /** Read as a value, so that a later [lock] in the same transaction loads the row afresh. */
    @Query("SELECT c.code FROM SignUpCode c WHERE c.id = 1")
    fun currentCode(): String?
}
