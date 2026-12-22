package com.nclex.model

import jakarta.persistence.*
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID

/** How long a student has to cancel their own deletion request. */
const val DELETION_GRACE_DAYS = 30L

@Entity
@Table(name = "users")
data class User(
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    val id: UUID = UUID.randomUUID(),

    @Column(nullable = false, unique = true)
    val email: String,

    @Column(name = "password_hash", nullable = false)
    var passwordHash: String,

    @Column(nullable = false)
    @Enumerated(EnumType.STRING)
    var role: UserRole = UserRole.USER,

    @Column(name = "token_version", nullable = false)
    var tokenVersion: Int = 0,

    @Column(name = "deletion_requested_at")
    var deletionRequestedAt: Instant? = null,

    @Column(name = "deletion_scheduled_at")
    var deletionScheduledAt: Instant? = null,

    @Column(name = "created_at", nullable = false, updatable = false)
    val createdAt: Instant = Instant.now(),

    @Column(name = "updated_at", nullable = false)
    var updatedAt: Instant = Instant.now()
) {
    /** What [deletionRequestedAt] holds when the student's own request set it. */
    @get:Transient
    val studentRequestedAt: Instant?
        get() = deletionScheduledAt?.minus(DELETION_GRACE_DAYS, ChronoUnit.DAYS)

    /** Deactivated by an admin, who sets [deletionRequestedAt] alone or overwrites the student's. */
    @get:Transient
    val deactivated: Boolean
        get() = deletionRequestedAt != null && deletionRequestedAt != studentRequestedAt
}

enum class UserRole {
    USER, ADMIN
}
