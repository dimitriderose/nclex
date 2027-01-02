package com.nclex.auth

import com.nclex.exception.AccountAwaitingApprovalException
import com.nclex.exception.AccountDeactivatedException
import com.nclex.exception.SignUpLinkException
import com.nclex.exception.AccountPendingDeletionException
import com.nclex.exception.ConflictException
import com.nclex.exception.UnauthorizedException
import com.nclex.exception.ValidationException
import com.nclex.model.RefreshToken
import com.nclex.model.User
import com.nclex.model.UserStats
import com.nclex.repository.RefreshTokenRepository
import com.nclex.repository.UserRepository
import com.nclex.repository.UserStatsRepository
import io.mockk.*
import io.mockk.impl.annotations.MockK
import io.mockk.junit5.MockKExtension
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.extension.ExtendWith
import org.springframework.security.crypto.bcrypt.BCrypt
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder
import java.time.Instant
import java.util.UUID

@ExtendWith(MockKExtension::class)
class AuthServiceTest {

    @MockK
    private lateinit var userRepository: UserRepository

    @MockK
    private lateinit var userStatsRepository: UserStatsRepository

    @MockK
    private lateinit var refreshTokenRepository: RefreshTokenRepository

    @MockK
    private lateinit var signUpService: SignUpService

    private lateinit var authService: AuthService

    private val passwordEncoder = BCryptPasswordEncoder(12)
    private val refreshExpirationMs = 604800000L // 7 days

    @BeforeEach
    fun setUp() {
        authService = AuthService(
            userRepository, userStatsRepository, refreshTokenRepository, signUpService, refreshExpirationMs
        )
        // Open sign-up, as by default.
        every { signUpService.admit(any()) } returns true
    }

    // -- register --

    @Test
    fun `register - success saves user with hashed password and creates UserStats`() {
        val email = "Test@Example.COM"
        val password = "validPass123"

        every { userRepository.existsByEmail("test@example.com") } returns false
        every { userRepository.saveAndFlush(any()) } answers { firstArg<User>().copy() }
        every { userStatsRepository.save(any()) } answers { firstArg<UserStats>().copy() }

        val user = authService.register(email, password)

        assertThat(user.email).isEqualTo("test@example.com")
        assertThat(user.passwordHash).isNotEqualTo(password)
        assertThat(passwordEncoder.matches(password, user.passwordHash)).isTrue()

        verify(exactly = 1) { userRepository.saveAndFlush(any()) }
        verify(exactly = 1) { userStatsRepository.save(match { it.userId == user.id }) }
    }

    @Test
    fun `register - normalizes email by trimming and lowercasing`() {
        val email = "  User@EXAMPLE.COM  "
        val password = "validPass123"

        every { userRepository.existsByEmail("user@example.com") } returns false
        every { userRepository.saveAndFlush(any()) } answers { firstArg() }
        every { userStatsRepository.save(any()) } answers { firstArg() }

        val user = authService.register(email, password)

        assertThat(user.email).isEqualTo("user@example.com")
        verify { userRepository.existsByEmail("user@example.com") }
    }

    @Test
    fun `register - password too short throws ValidationException`() {
        assertThatThrownBy {
            authService.register("test@test.com", "short")
        }.isInstanceOf(ValidationException::class.java)
            .hasMessageContaining("between 8 and 72")
    }

    @Test
    fun `register - password exactly 7 chars throws ValidationException`() {
        assertThatThrownBy {
            authService.register("test@test.com", "1234567")
        }.isInstanceOf(ValidationException::class.java)
    }

    @Test
    fun `register - password exactly 8 chars succeeds`() {
        val password = "12345678"
        every { userRepository.existsByEmail(any()) } returns false
        every { userRepository.saveAndFlush(any()) } answers { firstArg() }
        every { userStatsRepository.save(any()) } answers { firstArg() }

        val user = authService.register("test@test.com", password)
        assertThat(user).isNotNull
    }

    @Test
    fun `register - password exactly 72 chars succeeds`() {
        val password = "a".repeat(72)
        every { userRepository.existsByEmail(any()) } returns false
        every { userRepository.saveAndFlush(any()) } answers { firstArg() }
        every { userStatsRepository.save(any()) } answers { firstArg() }

        val user = authService.register("test@test.com", password)
        assertThat(user).isNotNull
    }

    @Test
    fun `register - password 73 chars throws ValidationException`() {
        assertThatThrownBy {
            authService.register("test@test.com", "a".repeat(73))
        }.isInstanceOf(ValidationException::class.java)
            .hasMessageContaining("between 8 and 72")
    }

    @Test
    fun `register - password 100 chars throws ValidationException`() {
        assertThatThrownBy {
            authService.register("test@test.com", "a".repeat(100))
        }.isInstanceOf(ValidationException::class.java)
    }

    @Test
    fun `password limit counts UTF-8 bytes`() {
        authService.validatePasswordLength("é".repeat(36)) // 72 bytes

        listOf("é".repeat(37), "a".repeat(71) + "é", "😀".repeat(19)).forEach {
            assertThatThrownBy { authService.validatePasswordLength(it) }
                .isInstanceOf(ValidationException::class.java)
                .hasMessage("Password is too long. Use fewer accented or special characters.")
        }
        assertThatThrownBy { authService.validatePasswordLength("é".repeat(73)) }
            .hasMessageContaining("between 8 and 72")
    }

    @Test
    fun `register - duplicate email throws ConflictException`() {
        every { userRepository.existsByEmail("test@test.com") } returns true

        assertThatThrownBy {
            authService.register("test@test.com", "validPass123")
        }.isInstanceOf(ConflictException::class.java)
            .hasMessageContaining("already exists")
    }

    // -- login --

    @Test
    fun `login - success returns user`() {
        val password = "validPass123"
        val hashedPassword = passwordEncoder.encode(password)
        val user = User(email = "test@test.com", passwordHash = hashedPassword)

        every { userRepository.findByEmail("test@test.com") } returns user

        val result = authService.login("test@test.com", password)

        assertThat(result).isEqualTo(user)
    }

    @Test
    fun `login - normalizes email`() {
        val password = "validPass123"
        val hashedPassword = passwordEncoder.encode(password)
        val user = User(email = "test@test.com", passwordHash = hashedPassword)

        every { userRepository.findByEmail("test@test.com") } returns user

        val result = authService.login("  TEST@TEST.COM  ", password)

        assertThat(result).isEqualTo(user)
        verify { userRepository.findByEmail("test@test.com") }
    }

    @Test
    fun `login - a deactivated account is refused only after the password matches`() {
        val user = User(
            email = "test@test.com",
            passwordHash = passwordEncoder.encode("validPass123"),
            deletionRequestedAt = Instant.now()
        )
        every { userRepository.findByEmail("test@test.com") } returns user

        assertThatThrownBy { authService.login("test@test.com", "validPass123") }
            .isInstanceOf(AccountDeactivatedException::class.java)
            .hasMessage("This account has been deactivated. Contact the site administrator.")
        assertThatThrownBy { authService.login("test@test.com", "wrongPass123") }
            .isInstanceOf(UnauthorizedException::class.java)
    }

    @Test
    fun `register - an account that needs approval is saved without it`() {
        every { signUpService.admit("code") } returns false
        every { userRepository.existsByEmail("test@example.com") } returns false
        every { userRepository.saveAndFlush(any()) } answers { firstArg() }
        every { userStatsRepository.save(any()) } answers { firstArg() }

        assertThat(authService.register("test@example.com", "validPass123", "code").waitingForApproval).isTrue()
    }

    @Test
    fun `register - a refused code leaves the email unchecked`() {
        every { signUpService.admit(null) } throws SignUpLinkException()

        assertThatThrownBy { authService.register("test@example.com", "validPass123") }
            .isInstanceOf(SignUpLinkException::class.java)
        verify(exactly = 0) { userRepository.existsByEmail(any()) }
    }

    @Test
    fun `login - a waiting account is refused only after the password matches`() {
        val user = User(email = "test@test.com", passwordHash = passwordEncoder.encode("validPass123"), approvedAt = null)
        every { userRepository.findByEmail("test@test.com") } returns user

        assertThatThrownBy { authService.login("test@test.com", "validPass123") }
            .isInstanceOf(AccountAwaitingApprovalException::class.java)
        assertThatThrownBy { authService.login("test@test.com", "wrongPass123") }
            .isInstanceOf(UnauthorizedException::class.java)
    }

    @Test
    fun `login - pending deletion is reported before deactivation`() {
        val user = User(
            email = "test@test.com",
            passwordHash = passwordEncoder.encode("validPass123"),
            deletionRequestedAt = Instant.now(),
            deletionScheduledAt = Instant.parse("2027-01-21T12:00:00Z")
        )
        every { userRepository.findByEmail("test@test.com") } returns user

        assertThatThrownBy { authService.login("test@test.com", "validPass123") }
            .isInstanceOf(AccountPendingDeletionException::class.java)
    }

    @Test
    fun `login - wrong email throws UnauthorizedException`() {
        every { userRepository.findByEmail("wrong@test.com") } returns null

        assertThatThrownBy {
            authService.login("wrong@test.com", "anyPass123")
        }.isInstanceOf(UnauthorizedException::class.java)
            .hasMessageContaining("Invalid email or password")
    }

    @Test
    fun `login - an unknown email still gets one comparison at the same cost`() {
        every { userRepository.findByEmail("wrong@test.com") } returns null
        // The library call that does the comparison; it still runs.
        mockkStatic(BCrypt::class)
        try {
            assertThatThrownBy { authService.login("wrong@test.com", "password123") }
                .isInstanceOf(UnauthorizedException::class.java)

            verify(exactly = 1) { BCrypt.checkpw("password123", match<String> { it.startsWith("\$2a\$12\$") }) }
        } finally {
            unmockkStatic(BCrypt::class)
        }
    }

    @Test
    fun `login - wrong password throws UnauthorizedException`() {
        val user = User(
            email = "test@test.com",
            passwordHash = passwordEncoder.encode("correctPass")
        )
        every { userRepository.findByEmail("test@test.com") } returns user

        assertThatThrownBy {
            authService.login("test@test.com", "wrongPass1")
        }.isInstanceOf(UnauthorizedException::class.java)
            .hasMessageContaining("Invalid email or password")
    }

    // -- refresh tokens --

    private val owner = User(email = "test@test.com", passwordHash = "hash", tokenVersion = 2)

    private fun token(value: String, expiresInMs: Long = 600000, replacedBy: String? = null, replacedAgo: Long = 0) =
        RefreshToken(
            userId = owner.id,
            token = value,
            expiresAt = Instant.now().plusMillis(expiresInMs),
            replacedBy = replacedBy,
            replacedAt = replacedBy?.let { Instant.now().minusSeconds(replacedAgo) }
        )

    private fun stored(vararg tokens: RefreshToken) {
        every { refreshTokenRepository.findUserIdByToken(any()) } returns owner.id
        every { userRepository.findByIdForUpdate(owner.id) } returns owner
        every { refreshTokenRepository.findByToken(any()) } answers { tokens.find { it.token == firstArg<String>() } }
    }

    @Test
    fun `createRefreshToken - saves and returns token with correct expiry`() {
        every { userRepository.findByIdForUpdate(owner.id) } returns owner
        every { refreshTokenRepository.save(any()) } answers { firstArg<RefreshToken>().copy() }

        val result = authService.createRefreshToken(owner)

        assertThat(result.userId).isEqualTo(owner.id)
        assertThat(result.token).isNotBlank()
        assertThat(result.expiresAt).isAfter(Instant.now())

        verify(exactly = 1) { refreshTokenRepository.save(any()) }
    }

    @Test
    fun `createRefreshToken - refuses a changed or deleted user`() {
        every { userRepository.findByIdForUpdate(owner.id) } returnsMany listOf(owner.copy(tokenVersion = 3), null)

        repeat(2) {
            assertThatThrownBy { authService.createRefreshToken(owner) }
                .isInstanceOf(UnauthorizedException::class.java)
        }
        verify(exactly = 0) { refreshTokenRepository.save(any()) }
    }

    @Test
    fun `validateAndRotateRefreshToken - valid token rotates successfully`() {
        val existing = token("old-token")
        stored(existing)
        every { refreshTokenRepository.deleteStale(owner.id, any(), any()) } just Runs
        every { refreshTokenRepository.save(any()) } answers { firstArg<RefreshToken>().copy() }

        val result = authService.validateAndRotateRefreshToken("old-token")

        assertThat(result.user).isSameAs(owner)
        assertThat(result.refreshToken.userId).isEqualTo(owner.id)
        assertThat(result.refreshToken.token).isNotEqualTo("old-token")
        assertThat(existing.replacedBy).isEqualTo(result.refreshToken.token)
        assertThat(existing.replacedAt).isNotNull()
        verifyOrder {
            userRepository.findByIdForUpdate(owner.id)
            refreshTokenRepository.findByToken("old-token")
            refreshTokenRepository.save(any())
        }
    }

    @Test
    fun `validateAndRotateRefreshToken - just replaced token returns the latest successor`() {
        val latest = token("c")
        stored(token("a", replacedBy = "b", replacedAgo = 30), token("b", replacedBy = "c"), latest)

        assertThat(authService.validateAndRotateRefreshToken("a").refreshToken).isSameAs(latest)
        verify(exactly = 0) { refreshTokenRepository.save(any()) }
    }

    @Test
    fun `validateAndRotateRefreshToken - refuses a token replaced too long ago or without a successor`() {
        stored(
            token("late", replacedBy = "next", replacedAgo = 61),
            token("next"),
            token("orphan", replacedBy = "gone")
        )

        listOf("late", "orphan").forEach {
            assertThatThrownBy { authService.validateAndRotateRefreshToken(it) }
                .isInstanceOf(UnauthorizedException::class.java)
        }
        verify(exactly = 0) { refreshTokenRepository.deleteByUserId(any()) }
        verify(exactly = 0) { refreshTokenRepository.save(any()) }
    }

    @Test
    fun `validateAndRotateRefreshToken - refuses an account awaiting deletion and drops its tokens`() {
        owner.deletionScheduledAt = Instant.parse("2027-01-21T12:00:00Z")
        stored(token("old"))
        every { refreshTokenRepository.deleteByUserId(owner.id) } just Runs

        assertThatThrownBy { authService.validateAndRotateRefreshToken("old") }
            .isInstanceOf(AccountPendingDeletionException::class.java)
            .hasMessage("This account is scheduled for deletion on January 21, 2027.")
        verify { refreshTokenRepository.deleteByUserId(owner.id) }
        verify(exactly = 0) { refreshTokenRepository.save(any()) }
    }

    @Test
    fun `validateAndRotateRefreshToken - refuses a deactivated account and drops its tokens`() {
        owner.deletionRequestedAt = Instant.now()
        stored(token("old"))
        every { refreshTokenRepository.deleteByUserId(owner.id) } just Runs

        assertThatThrownBy { authService.validateAndRotateRefreshToken("old") }
            .isInstanceOf(AccountDeactivatedException::class.java)
        verify { refreshTokenRepository.deleteByUserId(owner.id) }
        verify(exactly = 0) { refreshTokenRepository.save(any()) }
    }

    @Test
    fun `validateAndRotateRefreshToken - refuses a waiting account and drops its tokens`() {
        owner.approvedAt = null
        stored(token("old"))
        every { refreshTokenRepository.deleteByUserId(owner.id) } just Runs

        assertThatThrownBy { authService.validateAndRotateRefreshToken("old") }
            .isInstanceOf(AccountAwaitingApprovalException::class.java)
        verify { refreshTokenRepository.deleteByUserId(owner.id) }
        verify(exactly = 0) { refreshTokenRepository.save(any()) }
    }

    @Test
    fun `validateAndRotateRefreshToken - invalid token throws UnauthorizedException`() {
        every { refreshTokenRepository.findUserIdByToken("bad-token") } returns null

        assertThatThrownBy {
            authService.validateAndRotateRefreshToken("bad-token")
        }.isInstanceOf(UnauthorizedException::class.java)
            .hasMessageContaining("Invalid refresh token")
    }

    @Test
    fun `validateAndRotateRefreshToken - token removed while waiting for the lock is refused`() {
        stored()

        assertThatThrownBy { authService.validateAndRotateRefreshToken("revoked") }
            .isInstanceOf(UnauthorizedException::class.java)
    }

    @Test
    fun `validateAndRotateRefreshToken - expired token throws UnauthorizedException`() {
        val expired = token("expired-token", expiresInMs = -1000)
        stored(expired)
        every { refreshTokenRepository.delete(expired) } just Runs

        assertThatThrownBy {
            authService.validateAndRotateRefreshToken("expired-token")
        }.isInstanceOf(UnauthorizedException::class.java)
            .hasMessageContaining("Refresh token expired")

        verify { refreshTokenRepository.delete(expired) }
    }

    @Test
    fun `deleteRefreshToken - deletes the token and its successors`() {
        stored(token("a", replacedBy = "b"), token("b"))
        every { refreshTokenRepository.deleteByToken(any()) } just Runs

        authService.deleteRefreshToken("a")

        verify(exactly = 1) { refreshTokenRepository.deleteByToken("a") }
        verify(exactly = 1) { refreshTokenRepository.deleteByToken("b") }
    }

    @Test
    fun `deleteRefreshToken - unknown token deletes nothing`() {
        every { refreshTokenRepository.findUserIdByToken("some-token") } returns null

        authService.deleteRefreshToken("some-token")

        verify(exactly = 0) { refreshTokenRepository.deleteByToken(any()) }
    }

    @Test
    fun `deleteAllRefreshTokens - deletes by userId`() {
        val userId = UUID.randomUUID()
        every { refreshTokenRepository.deleteByUserId(userId) } just Runs

        authService.deleteAllRefreshTokens(userId)

        verify(exactly = 1) { refreshTokenRepository.deleteByUserId(userId) }
    }
}
