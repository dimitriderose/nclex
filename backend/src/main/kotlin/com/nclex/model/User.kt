package com.nclex.model

import jakarta.persistence.*
import java.time.Instant
import java.time.LocalDate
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
    var email: String,

    @Column(name = "password_hash", nullable = false)
    var passwordHash: String,

    @Column(nullable = false)
    @Enumerated(EnumType.STRING)
    var role: UserRole = UserRole.USER,

    @Column(name = "token_version", nullable = false)
    var tokenVersion: Int = 0,

    /** The password was set by an admin, so only choosing a new one is allowed. */
    @Column(name = "must_change_password", nullable = false)
    var mustChangePassword: Boolean = false,

    @Column(name = "display_name", length = 50)
    var displayName: String? = null,

    @Column(name = "question_mode", nullable = false, length = 10)
    @Enumerated(EnumType.STRING)
    var questionMode: QuestionMode = QuestionMode.MC,

    /** The effective date of the last privacy change notice the student closed. */
    @Column(name = "privacy_notice_date")
    var privacyNoticeDate: LocalDate? = null,

    /** Null while a new account waits for an admin to approve it. */
    @Column(name = "approved_at")
    var approvedAt: Instant? = Instant.now(),

    /** The authenticator app's key, encrypted. */
    @Column(name = "totp_secret", columnDefinition = "text")
    var totpSecret: String? = null,

    @Column(name = "totp_enabled_at")
    var totpEnabledAt: Instant? = null,

    /** The 30 second step of the last code accepted, so that no code works twice. */
    @Column(name = "totp_last_step")
    var totpLastStep: Long? = null,

    /** When two-factor sign-in was set up; null until then. */
    @Column(name = "two_factor_at")
    var twoFactorAt: Instant? = null,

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

    @get:Transient
    val waitingForApproval: Boolean
        get() = approvedAt == null

    /** Deactivated by an admin, who sets [deletionRequestedAt] alone or overwrites the student's. */
    @get:Transient
    val deactivated: Boolean
        get() = deletionRequestedAt != null && deletionRequestedAt != studentRequestedAt
}

enum class UserRole {
    USER, ADMIN
}

/** What Practice opens on; NGN opens the case studies instead. */
enum class QuestionMode {
    MC, MIXED, NGN
}
