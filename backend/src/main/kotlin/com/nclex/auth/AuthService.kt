package com.nclex.auth

import com.nclex.exception.AccountAwaitingApprovalException
import com.nclex.exception.AccountDeactivatedException
import com.nclex.exception.AccountPendingDeletionException
import com.nclex.exception.ConflictException
import com.nclex.exception.SignUpLinkException
import com.nclex.exception.UnauthorizedException
import com.nclex.exception.ValidationException
import com.nclex.model.RefreshToken
import com.nclex.model.User
import com.nclex.model.UserStats
import com.nclex.repository.RefreshTokenRepository
import com.nclex.repository.UserRepository
import com.nclex.repository.UserStatsRepository
import org.springframework.beans.factory.annotation.Value
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Duration
import java.time.Instant
import java.util.UUID

/** How long a rotated token still works, for parallel tabs and lost responses. */
private val REPLACED_TOKEN_GRACE = Duration.ofSeconds(60)
private const val INVALID_REFRESH_TOKEN = "Invalid refresh token"
const val EMAIL_TAKEN_MESSAGE = "An account with this email already exists"

/** The user as read under the row lock, so the access token matches the refresh token. */
data class RefreshedSession(val user: User, val refreshToken: RefreshToken)

@Service
class AuthService(
    private val userRepository: UserRepository,
    private val userStatsRepository: UserStatsRepository,
    private val refreshTokenRepository: RefreshTokenRepository,
    private val signUpService: SignUpService,
    @Value("\${nclex.jwt.refresh-expiration-ms}") private val refreshExpirationMs: Long
) {
    private val passwordEncoder = BCryptPasswordEncoder(12)

    // Compared when there is no account, so that both cases do the same work.
    private val absentUserHash = passwordEncoder.encode(UUID.randomUUID().toString())

    // A refused link is thrown before anything is written, apart from a missing code being made.
    @Transactional(noRollbackFor = [SignUpLinkException::class])
    fun register(email: String, password: String, signUpCode: String? = null): User {
        // Before the email is looked at, so that only someone with the link can test addresses.
        val approved = signUpService.admit(signUpCode)
        val normalizedEmail = normalizeEmail(email)

        validatePasswordLength(password)

        if (userRepository.existsByEmail(normalizedEmail)) {
            throw ConflictException(EMAIL_TAKEN_MESSAGE)
        }

        val newUser = User(
            email = normalizedEmail,
            passwordHash = encodePassword(password),
            approvedAt = if (approved) Instant.now() else null
        )
        val user = try {
            userRepository.saveAndFlush(newUser)
        } catch (e: DataIntegrityViolationException) {
            // Another registration took the address first. Thrown on, so the transaction rolls back.
            throw ConflictException(EMAIL_TAKEN_MESSAGE, e)
        }

        // Initialize user stats
        userStatsRepository.save(UserStats(userId = user.id))

        return user
    }

    fun login(email: String, password: String): User {
        val user = userRepository.findByEmail(normalizeEmail(email))

        if (!passwordMatches(password, user) || user == null) {
            throw UnauthorizedException("Invalid email or password")
        }

        // Checked only after the password, so guessers learn nothing about the account.
        requireMaySignIn(user)

        return user
    }

    /** The checks every way of signing in makes, once the credential has proved who is asking. */
    fun requireMaySignIn(user: User) {
        // Pending deletion comes first, so that a deactivated student can still cancel it.
        user.deletionScheduledAt?.let { throw AccountPendingDeletionException.scheduledFor(it) }
        if (user.deactivated) throw AccountDeactivatedException()
        if (user.waitingForApproval) throw AccountAwaitingApprovalException()
    }

    fun normalizeEmail(email: String): String = email.trim().lowercase()

    fun validatePasswordLength(password: String) {
        if (password.length < 8 || password.length > 72) {
            throw ValidationException("Password must be between 8 and 72 characters")
        }
        // bcrypt ignores everything after 72 bytes.
        if (password.toByteArray(Charsets.UTF_8).size > 72) {
            throw ValidationException("Password is too long. Use fewer accented or special characters.")
        }
    }

    fun encodePassword(password: String): String = passwordEncoder.encode(password)

    /** False without a [user], after the same comparison. */
    fun passwordMatches(password: String, user: User?): Boolean {
        val matches = passwordEncoder.matches(password, user?.passwordHash ?: absentUserHash)
        return matches && user != null
    }

    /** [user] is the one whose credentials were checked: a change since then refuses the session. */
    @Transactional
    fun createRefreshToken(user: User): RefreshToken {
        val current = userRepository.findByIdForUpdate(user.id)
        if (current == null || current.tokenVersion != user.tokenVersion) {
            throw UnauthorizedException()
        }
        return saveRefreshToken(user.id)
    }

    // The refusals below delete tokens first, so those exceptions must not roll back.
    @Transactional(
        noRollbackFor = [
            UnauthorizedException::class,
            AccountPendingDeletionException::class,
            AccountDeactivatedException::class,
            AccountAwaitingApprovalException::class
        ]
    )
    fun validateAndRotateRefreshToken(token: String): RefreshedSession {
        val user = lockTokenOwner(token) ?: throw UnauthorizedException(INVALID_REFRESH_TOKEN)
        // Read after the lock: the row may have changed while waiting for it.
        val existing = refreshTokenRepository.findByToken(token)
            ?: throw UnauthorizedException(INVALID_REFRESH_TOKEN)
        val now = Instant.now()

        if (existing.expiresAt.isBefore(now)) {
            refreshTokenRepository.delete(existing)
            throw UnauthorizedException("Refresh token expired")
        }
        user.deletionScheduledAt?.let {
            refreshTokenRepository.deleteByUserId(user.id)
            throw AccountPendingDeletionException.scheduledFor(it)
        }
        if (user.deactivated) {
            refreshTokenRepository.deleteByUserId(user.id)
            throw AccountDeactivatedException()
        }
        if (user.waitingForApproval) {
            refreshTokenRepository.deleteByUserId(user.id)
            throw AccountAwaitingApprovalException()
        }

        val replacedBefore = now.minus(REPLACED_TOKEN_GRACE)
        existing.replacedAt?.let {
            if (it.isBefore(replacedBefore)) throw UnauthorizedException(INVALID_REFRESH_TOKEN)
            return RefreshedSession(user, latestSuccessor(existing))
        }

        refreshTokenRepository.deleteStale(user.id, now, replacedBefore)
        val successor = saveRefreshToken(user.id)
        existing.replacedBy = successor.token
        existing.replacedAt = now
        return RefreshedSession(user, successor)
    }

    /** Also deletes the token's successors, so a refresh in flight cannot outlive a logout. */
    @Transactional
    fun deleteRefreshToken(token: String): UUID? {
        val owner = lockTokenOwner(token) ?: return null
        var next: String? = token
        while (next != null) {
            val successor = refreshTokenRepository.findByToken(next)?.replacedBy
            refreshTokenRepository.deleteByToken(next)
            next = successor
        }
        return owner.id
    }

    @Transactional
    fun deleteAllRefreshTokens(userId: UUID) {
        refreshTokenRepository.deleteByUserId(userId)
    }

    // User row before token rows, the same order as AccountService.
    private fun lockTokenOwner(token: String): User? =
        refreshTokenRepository.findUserIdByToken(token)?.let { userRepository.findByIdForUpdate(it) }

    private fun latestSuccessor(token: RefreshToken): RefreshToken {
        var current = token
        while (true) {
            val next = current.replacedBy ?: return current
            current = refreshTokenRepository.findByToken(next)
                ?: throw UnauthorizedException(INVALID_REFRESH_TOKEN)
        }
    }

    private fun saveRefreshToken(userId: UUID): RefreshToken =
        refreshTokenRepository.save(
            RefreshToken(
                userId = userId,
                token = UUID.randomUUID().toString(),
                expiresAt = Instant.now().plusMillis(refreshExpirationMs)
            )
        )
}
