package com.nclex.account

import com.nclex.auth.AuthService
import com.nclex.auth.JwtUtil
import com.nclex.exception.AccountPendingDeletionException
import com.nclex.exception.ConflictException
import com.nclex.exception.GoneException
import com.nclex.exception.UnauthorizedException
import com.nclex.exception.ValidationException
import com.nclex.model.QuestionMode
import com.nclex.model.User
import com.nclex.repository.RefreshTokenRepository
import com.nclex.repository.UserRepository
import com.nclex.repository.WebAuthnCredentialRepository
import com.nclex.twofactor.AuthenticatorApp
import io.mockk.*
import jakarta.validation.Validation
import org.springframework.dao.DataIntegrityViolationException
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID

class AccountServiceTest {

    private val userRepository: UserRepository = mockk()
    private val refreshTokenRepository: RefreshTokenRepository = mockk(relaxUnitFun = true)
    private val authService = AuthService(userRepository, mockk(), refreshTokenRepository, mockk(), 1000)
    private val jwtUtil = JwtUtil("a".repeat(64), 60_000, 60_000)
    private val validator = Validation.buildDefaultValidatorFactory().validator
    private val passkeys: WebAuthnCredentialRepository = mockk()
    private val app: AuthenticatorApp = mockk { every { worksFor(any()) } returns false }
    private val service = AccountService(userRepository, authService, jwtUtil, validator, passkeys, app)

    private val password = "oldPassword1"
    private lateinit var user: User

    @BeforeEach
    fun setUp() {
        user = User(email = "test@test.com", passwordHash = authService.encodePassword(password), tokenVersion = 2)
        every { userRepository.findByIdForUpdate(any()) } returns null
        every { userRepository.findByIdForUpdate(user.id) } returns user
        every { userRepository.findIdByEmail(any()) } returns null
        every { userRepository.findIdByEmail("test@test.com") } returns user.id
        every { userRepository.save(any()) } answers { firstArg() }
        every { userRepository.saveAndFlush(any()) } answers { firstArg() }
        every { userRepository.existsByEmail(any()) } returns false
        every { userRepository.existsByEmail("taken@test.com") } returns true
        every { passkeys.deleteByUserId(any()) } returns 0
    }

    private fun assertSessionsRevoked() {
        assertThat(user.tokenVersion).isEqualTo(3)
        verify { refreshTokenRepository.deleteByUserId(user.id) }
    }

    private fun schedule(at: Instant = Instant.now().plus(5, ChronoUnit.DAYS).truncatedTo(ChronoUnit.MILLIS)): Instant {
        user.deletionRequestedAt = at.minus(30, ChronoUnit.DAYS)
        user.deletionScheduledAt = at
        return at
    }

    @Test
    fun `changePassword stores the new hash and revokes sessions`() {
        service.changePassword(user.id, password, "newPassword1")

        assertThat(authService.passwordMatches("newPassword1", user)).isTrue()
        assertSessionsRevoked()
    }

    @Test
    fun `changePassword rejects a wrong, short or unchanged password`() {
        assertThatThrownBy { service.changePassword(user.id, "wrongPassword", "newPassword1") }
            .isInstanceOf(ValidationException::class.java).hasMessage("Current password is incorrect")
        assertThatThrownBy { service.changePassword(user.id, password, "short") }
            .isInstanceOf(ValidationException::class.java).hasMessageContaining("between 8 and 72")
        assertThatThrownBy { service.changePassword(user.id, password, password) }
            .isInstanceOf(ValidationException::class.java).hasMessageContaining("different")
        assertThatThrownBy { service.changePassword(UUID.randomUUID(), password, "newPassword1") }
            .isInstanceOf(UnauthorizedException::class.java)
        assertThat(user.tokenVersion).isEqualTo(2)
    }

    @Test
    fun `a reset removes the passkeys, a password change keeps them`() {
        service.changePassword(user.id, password, "newPassword1")
        verify(exactly = 0) { passkeys.deleteByUserId(any()) }

        service.resetPassword(jwtUtil.createPasswordResetToken(user.id, user.tokenVersion), "otherPassword1")
        verify(exactly = 1) { passkeys.deleteByUserId(user.id) }
    }

    @Test
    fun `a reset removes the passkeys when a working app remains`() {
        user.twoFactorAt = Instant.now()
        every { app.worksFor(user) } returns true

        service.resetPassword(jwtUtil.createPasswordResetToken(user.id, user.tokenVersion), "otherPassword1")

        verify(exactly = 1) { passkeys.deleteByUserId(user.id) }
    }

    @Test
    fun `a reset keeps the passkeys that are the only second step`() {
        user.twoFactorAt = Instant.now()

        val reset = service.resetPassword(jwtUtil.createPasswordResetToken(user.id, user.tokenVersion), "otherPassword1")

        assertThat(reset.passkeysDeleted).isFalse()
        verify(exactly = 0) { passkeys.deleteByUserId(any()) }
    }

    @Test
    fun `resetPassword works once`() {
        val token = jwtUtil.createPasswordResetToken(user.id, user.tokenVersion)

        service.resetPassword(token, "newPassword1")

        assertThat(authService.passwordMatches("newPassword1", user)).isTrue()
        assertSessionsRevoked()
        assertThatThrownBy { service.resetPassword(token, "otherPassword1") }
            .isInstanceOf(ValidationException::class.java).hasMessageContaining("invalid or has expired")
    }

    @Test
    fun `resetPassword rejects other tokens, missing users and bad passwords`() {
        val access = jwtUtil.createToken(user.id, user.email, "USER", user.tokenVersion)
        val cancel = jwtUtil.createCancelDeletionToken(user.id, Instant.now().plusSeconds(60))
        val orphan = jwtUtil.createPasswordResetToken(UUID.randomUUID(), 2)
        listOf(access, cancel, orphan, "garbage").forEach {
            assertThatThrownBy { service.resetPassword(it, "newPassword1") }
                .isInstanceOf(ValidationException::class.java).hasMessageContaining("invalid or has expired")
        }
        assertThatThrownBy { service.resetPassword(jwtUtil.createPasswordResetToken(user.id, 2), "short") }
            .isInstanceOf(ValidationException::class.java).hasMessageContaining("between 8 and 72")
    }

    @Test
    fun `requestDeletion schedules 30 days out and revokes sessions`() {
        service.requestDeletion(user.id, "  TEST@test.com ")

        assertThat(user.deletionScheduledAt).isEqualTo(user.deletionRequestedAt!!.plus(30, ChronoUnit.DAYS))
        assertSessionsRevoked()
        assertThatThrownBy { service.requestDeletion(user.id, user.email) }.isInstanceOf(ConflictException::class.java)
    }

    @Test
    fun `requestDeletion rejects a different email`() {
        assertThatThrownBy { service.requestDeletion(user.id, "other@test.com") }
            .isInstanceOf(ValidationException::class.java)
        assertThat(user.deletionScheduledAt).isNull()
    }

    @Test
    fun `cancelDeletion by token clears both columns`() {
        val token = jwtUtil.createCancelDeletionToken(user.id, schedule())

        service.cancelDeletion(token)

        assertThat(user.deletionScheduledAt).isNull()
        assertThat(user.deletionRequestedAt).isNull()
        assertThatThrownBy { service.cancelDeletion(token) }.isInstanceOf(ConflictException::class.java)
    }

    @Test
    fun `an admin deactivation survives a deletion request and its cancellation`() {
        val deactivatedAt = Instant.parse("2026-01-01T00:00:00Z")
        user.deletionRequestedAt = deactivatedAt

        service.requestDeletion(user.id, user.email)
        assertThat(user.deletionRequestedAt).isEqualTo(deactivatedAt)
        service.cancelDeletion(user.email, password)

        assertThat(user.deletionScheduledAt).isNull()
        assertThat(user.deletionRequestedAt).isEqualTo(deactivatedAt)
    }

    @Test
    fun `cancelDeletion rejects a link from an earlier request`() {
        val at = schedule()
        val stale = jwtUtil.createCancelDeletionToken(user.id, at.minusMillis(1))

        assertThatThrownBy { service.cancelDeletion(stale) }.isInstanceOf(ValidationException::class.java)
        assertThatThrownBy { service.cancelDeletion("garbage") }.isInstanceOf(ValidationException::class.java)
        assertThatThrownBy { service.cancelDeletion(jwtUtil.createCancelDeletionToken(UUID.randomUUID(), at)) }
            .isInstanceOf(ValidationException::class.java)
        assertThat(user.deletionScheduledAt).isEqualTo(at)
    }

    @Test
    fun `cancelDeletion by credentials clears the request`() {
        schedule()

        service.cancelDeletion(" Test@Test.com ", password)

        assertThat(user.deletionScheduledAt).isNull()
    }

    @Test
    fun `cancelDeletion by credentials rejects bad ones, nothing pending and a passed deadline`() {
        assertThatThrownBy { service.cancelDeletion(user.email, password) }.isInstanceOf(ConflictException::class.java)
        assertThatThrownBy { service.cancelDeletion(user.email, "wrongPassword") }
            .isInstanceOf(ValidationException::class.java)
        assertThatThrownBy { service.cancelDeletion("nobody@test.com", password) }
            .isInstanceOf(ValidationException::class.java)
        schedule(Instant.now().minusSeconds(1))
        assertThatThrownBy { service.cancelDeletion(user.email, password) }.isInstanceOf(GoneException::class.java)
        assertThat(user.deletionScheduledAt).isNotNull()
    }

    @Test
    fun `cancelDeletion with an unknown email still compares a password`() {
        val spy = spyk(authService)
        val service = AccountService(userRepository, spy, jwtUtil, validator, passkeys, app)

        assertThatThrownBy { service.cancelDeletion("nobody@test.com", password) }
            .isInstanceOf(ValidationException::class.java)

        verify(exactly = 1) { spy.passwordMatches(password, null) }
    }

    @Test
    fun `login reveals a pending deletion only after the right password`() {
        schedule(Instant.parse("2027-01-21T23:59:00Z"))
        every { userRepository.findByEmail(user.email) } returns user

        assertThatThrownBy { authService.login(user.email, "wrongPassword") }
            .isInstanceOf(UnauthorizedException::class.java)
        assertThatThrownBy { authService.login(user.email, password) }
            .isInstanceOf(AccountPendingDeletionException::class.java)
            .hasMessage("This account is scheduled for deletion on January 21, 2027.")
    }

    @Test
    fun `changeEmail stores the normalized address and revokes sessions`() {
        val change = service.changeEmail(user.id, password, "  New@Test.com ")

        assertThat(change.oldEmail).isEqualTo("test@test.com")
        assertThat(user.email).isEqualTo("new@test.com")
        assertSessionsRevoked()
    }

    @Test
    fun `changeEmail says only that the password is wrong, even for a taken address`() {
        listOf("taken@test.com", "not an address", user.email).forEach {
            assertThatThrownBy { service.changeEmail(user.id, "wrongPassword", it) }
                .isInstanceOf(ValidationException::class.java).hasMessage("Current password is incorrect")
        }
        verify(exactly = 0) { userRepository.existsByEmail(any()) }
    }

    @Test
    fun `changeEmail rejects a bad, unchanged or taken address`() {
        listOf("", "   ", "not an address", "a".repeat(60) + "@" + "b".repeat(60).plus(".").repeat(4) + "com").forEach {
            assertThatThrownBy { service.changeEmail(user.id, password, it) }
                .isInstanceOf(ValidationException::class.java).hasMessage("Invalid email format")
        }
        assertThatThrownBy { service.changeEmail(user.id, password, "TEST@test.com") }
            .isInstanceOf(ValidationException::class.java).hasMessageContaining("different")
        assertThatThrownBy { service.changeEmail(user.id, password, "taken@test.com") }
            .isInstanceOf(ConflictException::class.java).hasMessage("An account with this email already exists")
        assertThat(user.email).isEqualTo("test@test.com")
        assertThat(user.tokenVersion).isEqualTo(2)
    }

    @Test
    fun `changeEmail reports an address claimed meanwhile as taken`() {
        every { userRepository.saveAndFlush(any()) } throws DataIntegrityViolationException("duplicate key")

        assertThatThrownBy { service.changeEmail(user.id, password, "new@test.com") }
            .isInstanceOf(ConflictException::class.java).hasMessage("An account with this email already exists")
        verify(exactly = 0) { refreshTokenRepository.deleteByUserId(any()) }
    }

    @Test
    fun `updateDisplayName trims the name and clears a blank one, keeping sessions`() {
        service.updateDisplayName(user.id, "  Sam  ")
        assertThat(user.displayName).isEqualTo("Sam")
        // 50 characters as the database counts them, though 100 UTF-16 units.
        service.updateDisplayName(user.id, "\uD83D\uDE00".repeat(50))
        assertThat(user.displayName).hasSize(100)
        listOf("   ", null).forEach {
            user.displayName = "Sam"
            service.updateDisplayName(user.id, it)
            assertThat(user.displayName).isNull()
        }
        assertThat(user.tokenVersion).isEqualTo(2)
    }

    @Test
    fun `updateDisplayName keeps joined emoji and clears a name of only joiners`() {
        val family = "\uD83D\uDC69\u200D\uD83D\uDC67"
        service.updateDisplayName(user.id, family)
        assertThat(user.displayName).isEqualTo(family)

        service.updateDisplayName(user.id, "\u200D\u200D")
        assertThat(user.displayName).isNull()
    }

    @Test
    fun `updateDisplayName rejects long names and hidden characters`() {
        listOf("a".repeat(51), "a\u0000b", "a\nb", "a\u202Eb", "a\u200Bb", "a\uD800b").forEach {
            assertThatThrownBy { service.updateDisplayName(user.id, it) }.isInstanceOf(ValidationException::class.java)
        }
        assertThat(user.displayName).isNull()
    }

    @Test
    fun `updateQuestionMode accepts only the three modes`() {
        service.updateQuestionMode(user.id, "NGN")
        assertThat(user.questionMode).isEqualTo(QuestionMode.NGN)
        listOf(null, "", "ngn", "OTHER").forEach {
            assertThatThrownBy { service.updateQuestionMode(user.id, it) }.isInstanceOf(ValidationException::class.java)
        }
        assertThat(user.questionMode).isEqualTo(QuestionMode.NGN)
    }

    @Test
    fun `choosing a password ends the temporary one`() {
        user.mustChangePassword = true
        service.changePassword(user.id, password, "newPassword1")
        assertThat(user.mustChangePassword).isFalse()

        user.mustChangePassword = true
        service.resetPassword(jwtUtil.createPasswordResetToken(user.id, user.tokenVersion), "otherPassword1")
        assertThat(user.mustChangePassword).isFalse()
    }
}
