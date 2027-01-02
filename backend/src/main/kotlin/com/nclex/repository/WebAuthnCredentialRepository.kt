package com.nclex.repository

import com.nclex.model.WebAuthnCredential
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import java.util.UUID

/** Writes are made with the owner's user row locked, so they cannot undo one another. */
interface WebAuthnCredentialRepository : JpaRepository<WebAuthnCredential, UUID> {
    fun findByUserIdOrderByCreatedAt(userId: UUID): List<WebAuthnCredential>
    fun findByCredentialId(credentialId: String): WebAuthnCredential?
    fun existsByCredentialId(credentialId: String): Boolean
    fun findByIdAndUserId(id: UUID, userId: UUID): WebAuthnCredential?
    fun countByUserId(userId: UUID): Long
    fun existsByUserIdAndFactorRpId(userId: UUID, factorRpId: String): Boolean
    fun countByUserIdAndFactorRpId(userId: UUID, factorRpId: String): Long

    @Modifying
    @Query("DELETE FROM WebAuthnCredential c WHERE c.userId = :userId")
    fun deleteByUserId(userId: UUID): Int
}
