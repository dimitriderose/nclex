package com.nclex.model

import jakarta.persistence.*
import java.time.Instant
import java.util.UUID

/** Finishes a sign-in once, for when the phone or passkey is not to hand. */
@Entity
@Table(name = "recovery_codes")
class RecoveryCode(
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    val id: UUID = UUID.randomUUID(),

    @Column(name = "user_id", nullable = false)
    val userId: UUID,

    @Column(name = "code_hash", nullable = false, length = 100)
    val codeHash: String,

    @Column(name = "created_at", nullable = false, updatable = false)
    val createdAt: Instant = Instant.now(),

    @Column(name = "used_at")
    var usedAt: Instant? = null
)
