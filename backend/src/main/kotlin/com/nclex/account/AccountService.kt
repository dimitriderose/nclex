package com.nclex.account

import com.nclex.auth.AuthService
import com.nclex.auth.EMAIL_TAKEN_MESSAGE
import com.nclex.auth.JwtUtil
import com.nclex.exception.ConflictException
import com.nclex.exception.GoneException
import com.nclex.exception.UnauthorizedException
import com.nclex.exception.ValidationException
import com.nclex.model.DELETION_GRACE_DAYS
import com.nclex.model.QuestionMode
import com.nclex.model.User
import com.nclex.repository.UserRepository
import com.nclex.repository.WebAuthnCredentialRepository
import com.nclex.twofactor.AuthenticatorApp
import jakarta.validation.Validator
import jakarta.validation.constraints.Email
import jakarta.validation.constraints.NotBlank
import jakarta.validation.constraints.Size
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.util.UUID

private const val INVALID_RESET_LINK = "This reset link is invalid or has expired. Request a new one."
private const val INVALID_CANCEL_LINK = "This cancellation link is invalid or has expired."
private const val WRONG_PASSWORD = "Current password is incorrect"
private const val MAX_DISPLAY_NAME_LENGTH = 50
private val DAY = Regex("""\d{4}-\d{2}-\d{2}""")

/** Registration's rule for an address, plus the size of the column. */
private class NewEmail(
    @field:NotBlank
    @field:Email
    @field:Size(max = 255)
    val email: String
)

data class PasswordReset(val user: User, val passkeysDeleted: Boolean)

/** [oldEmail] is where the notice of the change goes. */
data class EmailChange(val user: User, val oldEmail: String)

/**
 * Every method locks the user row first, so concurrent changes (two uses of one reset link,
 * a cancellation racing the deletion job) are applied one at a time.
 */
@Service
class AccountService(
    private val userRepository: UserRepository,
    private val authService: AuthService,
    private val jwtUtil: JwtUtil,
    private val validator: Validator,
    private val passkeys: WebAuthnCredentialRepository,
    private val app: AuthenticatorApp
) {

    @Transactional
    fun changePassword(userId: UUID, currentPassword: String, newPassword: String): User {
        val user = lockSignedInUser(userId)
        requireCurrentPassword(currentPassword, user)
        authService.validatePasswordLength(newPassword)
        if (authService.passwordMatches(newPassword, user)) {
            throw ValidationException("New password must be different from the current password")
        }
        user.passwordHash = authService.encodePassword(newPassword)
        user.mustChangePassword = false
        return revokeSessions(user)
    }

    @Transactional
    fun changeEmail(userId: UUID, currentPassword: String, newEmail: String): EmailChange {
        val user = lockSignedInUser(userId)
        // Before anything that says whether an address is taken.
        requireCurrentPassword(currentPassword, user)
        val email = validEmail(newEmail)
        if (email == user.email) {
            throw ValidationException("New email must be different from the current email")
        }
        val oldEmail = user.email
        moveToEmail(user, email)
        return EmailChange(revokeSessions(user), oldEmail)
    }

    /** [newEmail] as it would be stored. Shared, with [moveToEmail], with the admin's edit. */
    fun validEmail(newEmail: String): String {
        val email = authService.normalizeEmail(newEmail)
        if (validator.validate(NewEmail(email)).isNotEmpty()) {
            throw ValidationException("Invalid email format")
        }
        return email
    }

    /** For a locked [user] and an [email] from [validEmail] that is not already theirs. */
    fun moveToEmail(user: User, email: String) {
        if (userRepository.existsByEmail(email)) {
            throw ConflictException(EMAIL_TAKEN_MESSAGE)
        }
        user.email = email
        flushNewEmail(user)
    }

    @Transactional
    fun updateDisplayName(userId: UUID, displayName: String?): User {
        val user = lockSignedInUser(userId)
        user.displayName = cleanDisplayName(displayName)
        return saveProfile(user)
    }

    @Transactional
    fun updateQuestionMode(userId: UUID, questionMode: String?): User {
        val user = lockSignedInUser(userId)
        user.questionMode = QuestionMode.entries.find { it.name == questionMode }
            ?: throw ValidationException("Question mode must be MC, MIXED or NGN")
        return saveProfile(user)
    }

    /** [date] is when the change in the notice last closed takes effect, which may be before the one stored. */
    @Transactional
    fun closePrivacyNotice(userId: UUID, date: String?): User {
        val closed = parseDay(date) ?: throw ValidationException("Date must be a day written as YYYY-MM-DD")
        val user = lockSignedInUser(userId)
        if (closed == user.privacyNoticeDate) return user
        user.privacyNoticeDate = closed
        return saveProfile(user)
    }

    @Transactional
    fun resetPassword(token: String, newPassword: String): PasswordReset {
        val claims = jwtUtil.validatePasswordResetToken(token) ?: throw ValidationException(INVALID_RESET_LINK)
        val user = userRepository.findByIdForUpdate(UUID.fromString(claims.subject))
        // A reset bumps tokenVersion, which makes the link single use.
        if (user == null || (claims[JwtUtil.RESET_VERSION_CLAIM] as? Number)?.toInt() != user.tokenVersion) {
            throw ValidationException(INVALID_RESET_LINK)
        }
        authService.validatePasswordLength(newPassword)
        user.passwordHash = authService.encodePassword(newPassword)
        // A reset is how a hijacked account is taken back, and whoever had it may have added a passkey.
        // They are kept only when they are the one second step, which the account can't do without.
        val onlySecondStep = user.twoFactorAt != null && !app.worksFor(user)
        val deleted = if (onlySecondStep) 0 else passkeys.deleteByUserId(user.id)
        user.mustChangePassword = false
        return PasswordReset(revokeSessions(user), passkeysDeleted = deleted > 0)
    }

    @Transactional
    fun requestDeletion(userId: UUID, confirmEmail: String): User {
        val user = lockSignedInUser(userId)
        if (!confirmEmail.trim().equals(user.email, ignoreCase = true)) {
            throw ValidationException("The email you typed does not match your account")
        }
        if (user.deletionScheduledAt != null) {
            throw ConflictException("This account is already scheduled for deletion")
        }
        // Millisecond precision survives the database round trip and matches the cancel link's claim.
        val now = Instant.now().truncatedTo(ChronoUnit.MILLIS)
        // An existing value is an admin's deactivation; keep it.
        user.deletionRequestedAt = user.deletionRequestedAt ?: now
        user.deletionScheduledAt = now.plus(DELETION_GRACE_DAYS, ChronoUnit.DAYS)
        return revokeSessions(user)
    }

    @Transactional
    fun cancelDeletion(token: String): User {
        val claims = jwtUtil.validateCancelDeletionToken(token) ?: throw ValidationException(INVALID_CANCEL_LINK)
        val user = userRepository.findByIdForUpdate(UUID.fromString(claims.subject))
            ?: throw ValidationException(INVALID_CANCEL_LINK)
        val scheduledAt = pendingDeletionDate(user)
        // A link from an earlier, already cancelled request must not cancel a newer one.
        if ((claims[JwtUtil.DELETION_AT_CLAIM] as? Number)?.toLong() != scheduledAt.toEpochMilli()) {
            throw ValidationException(INVALID_CANCEL_LINK)
        }
        return restore(user, scheduledAt)
    }

    @Transactional
    fun cancelDeletion(email: String, password: String): User {
        val user = userRepository.findIdByEmail(authService.normalizeEmail(email))
            ?.let { userRepository.findByIdForUpdate(it) }
        if (!authService.passwordMatches(password, user) || user == null) {
            throw ValidationException("Invalid email or password")
        }
        return restore(user, pendingDeletionDate(user))
    }

    private fun lockSignedInUser(userId: UUID): User =
        userRepository.findByIdForUpdate(userId) ?: throw UnauthorizedException()

    private fun requireCurrentPassword(password: String, user: User) {
        if (!authService.passwordMatches(password, user)) {
            throw ValidationException(WRONG_PASSWORD)
        }
    }

    // Flushed here so that losing a race for the address is a conflict, not a failure at commit.
    private fun flushNewEmail(user: User) {
        try {
            userRepository.saveAndFlush(user)
        } catch (e: DataIntegrityViolationException) {
            // Thrown on, so the transaction, now unusable, rolls back.
            throw ConflictException(EMAIL_TAKEN_MESSAGE, e)
        }
    }

    // Four-digit years only: the database can't hold every year LocalDate can.
    private fun parseDay(date: String?): LocalDate? =
        date?.takeIf { it.matches(DAY) }?.let { runCatching { LocalDate.parse(it) }.getOrNull() }

    private fun cleanDisplayName(displayName: String?): String? {
        val name = displayName?.trim().orEmpty()
        // Code points, as the column counts them.
        if (name.codePointCount(0, name.length) > MAX_DISPLAY_NAME_LENGTH) {
            throw ValidationException("Display name must be $MAX_DISPLAY_NAME_LENGTH characters or fewer")
        }
        if (hasHiddenCharacters(name)) {
            throw ValidationException("Display name can't contain hidden or control characters")
        }
        return name.takeUnless(::showsNothing)
    }

    private fun saveProfile(user: User): User {
        user.updatedAt = Instant.now()
        return userRepository.save(user)
    }

    private fun pendingDeletionDate(user: User): Instant =
        user.deletionScheduledAt ?: throw ConflictException("This account is not scheduled for deletion")

    private fun restore(user: User, scheduledAt: Instant): User {
        if (!scheduledAt.isAfter(Instant.now())) {
            throw GoneException("The deadline to cancel this deletion has passed")
        }
        // Clear it only if the student's own request set it, not an admin's deactivation.
        if (!user.deactivated) {
            user.deletionRequestedAt = null
        }
        user.deletionScheduledAt = null
        user.updatedAt = Instant.now()
        return userRepository.save(user)
    }

    private fun revokeSessions(user: User): User {
        user.tokenVersion++
        user.updatedAt = Instant.now()
        authService.deleteAllRefreshTokens(user.id)
        return userRepository.save(user)
    }
}
