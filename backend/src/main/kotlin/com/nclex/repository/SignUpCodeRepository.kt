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
}
