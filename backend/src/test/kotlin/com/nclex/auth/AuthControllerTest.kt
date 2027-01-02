package com.nclex.auth

import com.nclex.account.AccountService
import com.nclex.account.PasswordReset
import com.nclex.audit.AuditLogger
import com.nclex.config.RateLimitService
import com.nclex.email.AccountEmails
import com.nclex.exception.AccountPendingDeletionException
import com.nclex.exception.RateLimitException
import com.nclex.exception.UnauthorizedException
import com.nclex.model.AuditLog
import com.nclex.model.RefreshToken
import com.nclex.model.User
import com.nclex.model.UserRole
import com.nclex.repository.UserRepository
import io.mockk.*
import jakarta.servlet.http.Cookie
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Nested
import org.junit.jupiter.api.Test
import com.nclex.twofactor.TwoFactorSignIn
import java.time.Instant
import java.util.UUID

class AuthControllerTest {

    private val authService: AuthService = mockk()
    private val jwtUtil: JwtUtil = mockk()
    private val rateLimitService: RateLimitService = mockk()
    private val auditLogger: AuditLogger = mockk()
    private val userRepository: UserRepository = mockk()
    private val accountService: AccountService = mockk()
    private val accountEmails: AccountEmails = mockk()
    private val httpRequest: HttpServletRequest = mockk()
    private val httpResponse: HttpServletResponse = mockk()
    private val signUpService: SignUpService = mockk()
    private val twoFactorSignIn: TwoFactorSignIn = mockk()

    private lateinit var controller: AuthController

    @BeforeEach
    fun setUp() {
        controller = AuthController(authService, jwtUtil, rateLimitService, auditLogger, userRepository, accountService, accountEmails, mockk(), signUpService, twoFactorSignIn, SessionStarter(authService, jwtUtil))
        every { auditLogger.log(any(), any(), any(), any(), any()) } returns AuditLog(eventType = "test")
        every { httpRequest.getHeader("X-Real-IP") } returns null
    }

    // ── register ───────────────────────────────────────────────────

    @Nested
    inner class Register {

        @Test
        fun `successful registration returns 200 with email and sets refresh cookie`() {
            val user = User(email = "test@test.com", passwordHash = "hash", role = UserRole.USER)
            val refreshToken = RefreshToken(userId = user.id, token = "refresh-123", expiresAt = Instant.now().plusMillis(604800000))
            every { httpRequest.remoteAddr } returns "127.0.0.1"
            every { httpRequest.cookies } returns null
            every { rateLimitService.tryConsumeRegister("127.0.0.1") } returns true
            every { authService.register("test@test.com", "password123") } returns user
            every { jwtUtil.createToken(user.id, user.email, "USER", 0) } returns "token123"
            every { jwtUtil.addTokenCookie(httpResponse, "token123") } just Runs
            every { authService.createRefreshToken(user) } returns refreshToken
            every { jwtUtil.addRefreshCookie(httpResponse, "refresh-123") } just Runs

            val result = controller.register(
                RegisterRequest("test@test.com", "password123", ageConfirmed = true),
                httpRequest, httpResponse
            )

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body!!.message).isEqualTo("Registration successful")
            assertThat(result.body!!.email).isEqualTo("test@test.com")
            verify { jwtUtil.addTokenCookie(httpResponse, "token123") }
            verify { jwtUtil.addRefreshCookie(httpResponse, "refresh-123") }
            verify { auditLogger.log("USER_REGISTERED", user.id, any(), eq("127.0.0.1"), any()) }
        }

        @Test
        fun `an account that has to be approved gets no session`() {
            val user = User(email = "test@test.com", passwordHash = "hash", approvedAt = null)
            every { httpRequest.remoteAddr } returns "127.0.0.1"
            every { rateLimitService.tryConsumeRegister("127.0.0.1") } returns true
            every { authService.register("test@test.com", "password123", "code") } returns user

            val result = controller.register(
                RegisterRequest("test@test.com", "password123", ageConfirmed = true, signUpCode = "code"),
                httpRequest, httpResponse
            )

            assertThat(result.statusCode.value()).isEqualTo(202)
            assertThat(result.body!!.waitingForApproval).isTrue()
            verify(exactly = 0) { authService.createRefreshToken(any()) }
            verify(exactly = 0) { jwtUtil.addTokenCookie(any(), any()) }
        }

        @Test
        fun `says whether a sign-up link is needed`() {
            every { signUpService.approvalRequired } returns true
            assertThat(controller.signUpInfo().body!!.linkRequired).isTrue()
        }

        @Test
        fun `rate limit exceeded throws RateLimitException`() {
            every { httpRequest.remoteAddr } returns "192.168.1.1"
            every { rateLimitService.tryConsumeRegister("192.168.1.1") } returns false

            assertThatThrownBy {
                controller.register(
                    RegisterRequest("test@test.com", "password123", ageConfirmed = true),
                    httpRequest, httpResponse
                )
            }.isInstanceOf(RateLimitException::class.java)
                .hasMessageContaining("Registration rate limit")
        }
    }

    // ── login ──────────────────────────────────────────────────────

    @Nested
    inner class Login {

        @Test
        fun `successful login returns 200 with email and sets refresh cookie`() {
            val user = User(email = "test@test.com", passwordHash = "hash", role = UserRole.ADMIN, tokenVersion = 3)
            val refreshToken = RefreshToken(userId = user.id, token = "refresh-admin", expiresAt = Instant.now().plusMillis(604800000))
            every { httpRequest.remoteAddr } returns "10.0.0.1"
            every { httpRequest.cookies } returns null
            every { rateLimitService.tryConsumeLogin("10.0.0.1") } returns true
            every { authService.login("test@test.com", "password123") } returns user
            every { jwtUtil.createToken(user.id, user.email, "ADMIN", 3) } returns "admin-token"
            every { jwtUtil.addTokenCookie(httpResponse, "admin-token") } just Runs
            every { authService.createRefreshToken(user) } returns refreshToken
            every { jwtUtil.addRefreshCookie(httpResponse, "refresh-admin") } just Runs

            val result = controller.login(
                LoginRequest("test@test.com", "password123"),
                httpRequest, httpResponse
            )

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body!!.message).isEqualTo("Login successful")
            assertThat(result.body!!.email).isEqualTo("test@test.com")
            verify { jwtUtil.addTokenCookie(httpResponse, "admin-token") }
            verify { jwtUtil.addRefreshCookie(httpResponse, "refresh-admin") }
            verify { auditLogger.log("USER_LOGIN", user.id, any(), eq("10.0.0.1"), any()) }
        }

        @Test
        fun `rate limit exceeded throws RateLimitException`() {
            every { httpRequest.remoteAddr } returns "192.168.1.1"
            every { rateLimitService.tryConsumeLogin("192.168.1.1") } returns false

            assertThatThrownBy {
                controller.login(
                    LoginRequest("test@test.com", "password123"),
                    httpRequest, httpResponse
                )
            }.isInstanceOf(RateLimitException::class.java)
                .hasMessageContaining("Login rate limit")
        }
    }

    // ── a session this browser already held ────────────────────────

    @Nested
    inner class ReplacedSession {

        private val user = User(email = "test@test.com", passwordHash = "hash")

        @BeforeEach
        fun setUpClient() {
            every { httpRequest.remoteAddr } returns "10.0.0.2"
            every { httpRequest.cookies } returns arrayOf(Cookie("nclex_refresh", "old"))
            every { rateLimitService.tryConsumeLogin(any()) } returns true
            every { rateLimitService.tryConsumeRegister(any()) } returns true
            every { jwtUtil.createToken(any(), any(), any(), any()) } returns "access"
            every { jwtUtil.addTokenCookie(httpResponse, any()) } just Runs
            every { jwtUtil.addRefreshCookie(httpResponse, any()) } just Runs
            every { authService.createRefreshToken(user) } returns
                RefreshToken(userId = user.id, token = "new", expiresAt = Instant.now().plusSeconds(60))
            every { authService.deleteRefreshToken("old") } returns user.id
        }

        @Test
        fun `login ends it once the new session exists`() {
            every { authService.login("test@test.com", "password123") } returns user

            controller.login(LoginRequest("test@test.com", "password123"), httpRequest, httpResponse)

            verifyOrder {
                authService.createRefreshToken(user)
                authService.deleteRefreshToken("old")
                jwtUtil.addRefreshCookie(httpResponse, "new")
            }
        }

        @Test
        fun `register ends it once the new session exists`() {
            every { authService.register("test@test.com", "password123") } returns user

            controller.register(RegisterRequest("test@test.com", "password123", ageConfirmed = true), httpRequest, httpResponse)

            verifyOrder {
                authService.createRefreshToken(user)
                authService.deleteRefreshToken("old")
            }
        }

        @Test
        fun `refused credentials leave it alone`() {
            every { authService.login(any(), any()) } throws UnauthorizedException("Invalid email or password")

            assertThatThrownBy {
                controller.login(LoginRequest("test@test.com", "wrong"), httpRequest, httpResponse)
            }.isInstanceOf(UnauthorizedException::class.java)
            verify(exactly = 0) { authService.deleteRefreshToken(any()) }
        }
    }

    // ── logout ─────────────────────────────────────────────────────

    @Nested
    inner class Logout {

        @Test
        fun `clears both cookies and deletes refresh token from DB`() {
            val refreshCookie = Cookie("nclex_refresh", "refresh-token-value")
            every { httpRequest.cookies } returns arrayOf(refreshCookie)
            val owner = UUID.randomUUID()
            every { authService.deleteRefreshToken("refresh-token-value") } returns owner
            every { httpRequest.getAttribute("userId") } returns null
            every { httpRequest.remoteAddr } returns "127.0.0.1"
            every { jwtUtil.clearTokenCookie(httpResponse) } just Runs
            every { jwtUtil.clearRefreshCookie(httpResponse) } just Runs

            val result = controller.logout(httpRequest, httpResponse)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body!!.message).isEqualTo("Logged out successfully")
            verify { authService.deleteRefreshToken("refresh-token-value") }
            verify { jwtUtil.clearTokenCookie(httpResponse) }
            verify { jwtUtil.clearRefreshCookie(httpResponse) }
            // The access token had expired, so the refresh token says who signed out.
            verify { auditLogger.log("USER_LOGOUT", owner, null, "127.0.0.1", emptyMap()) }
        }

        @Test
        fun `logout without refresh cookie still clears cookies`() {
            every { httpRequest.cookies } returns null
            every { httpRequest.getAttribute("userId") } returns null
            every { jwtUtil.clearTokenCookie(httpResponse) } just Runs
            every { jwtUtil.clearRefreshCookie(httpResponse) } just Runs

            val result = controller.logout(httpRequest, httpResponse)

            assertThat(result.statusCode.value()).isEqualTo(200)
            verify(exactly = 0) { authService.deleteRefreshToken(any()) }
            verify { jwtUtil.clearTokenCookie(httpResponse) }
            verify { jwtUtil.clearRefreshCookie(httpResponse) }
            verify(exactly = 0) { auditLogger.log(any(), any(), any(), any(), any()) }
        }

        @Test
        fun `logs the signed-in user`() {
            val userId = UUID.randomUUID()
            every { httpRequest.cookies } returns null
            every { httpRequest.getAttribute("userId") } returns userId
            every { httpRequest.remoteAddr } returns "127.0.0.1"
            every { jwtUtil.clearTokenCookie(httpResponse) } just Runs
            every { jwtUtil.clearRefreshCookie(httpResponse) } just Runs

            controller.logout(httpRequest, httpResponse)

            verify { auditLogger.log("USER_LOGOUT", userId, null, "127.0.0.1", emptyMap()) }
        }
    }

    // ── refresh ───────────────────────────────────────────────────

    @Nested
    inner class Refresh {

        @Test
        fun `valid refresh token issues new access token and rotates refresh`() {
            val userId = UUID.randomUUID()
            val user = User(id = userId, email = "test@test.com", passwordHash = "hash", role = UserRole.USER, tokenVersion = 2)
            val newRefresh = RefreshToken(userId = userId, token = "new-refresh", expiresAt = Instant.now().plusMillis(604800000))
            val refreshCookie = Cookie("nclex_refresh", "old-refresh")

            every { httpRequest.cookies } returns arrayOf(refreshCookie)
            every { authService.validateAndRotateRefreshToken("old-refresh") } returns RefreshedSession(user, newRefresh)
            every { jwtUtil.createToken(userId, "test@test.com", "USER", 2) } returns "new-access-token"
            every { jwtUtil.addTokenCookie(httpResponse, "new-access-token") } just Runs
            every { jwtUtil.addRefreshCookie(httpResponse, "new-refresh") } just Runs

            val result = controller.refresh(httpRequest, httpResponse)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body!!.message).isEqualTo("Token refreshed")
            assertThat(result.body!!.email).isEqualTo("test@test.com")
            verify { jwtUtil.addTokenCookie(httpResponse, "new-access-token") }
            verify { jwtUtil.addRefreshCookie(httpResponse, "new-refresh") }
        }

        @Test
        fun `missing refresh cookie throws UnauthorizedException`() {
            every { httpRequest.cookies } returns null

            assertThatThrownBy {
                controller.refresh(httpRequest, httpResponse)
            }.isInstanceOf(UnauthorizedException::class.java)
                .hasMessageContaining("No refresh token provided")
        }

        @Test
        fun `invalid refresh token throws UnauthorizedException`() {
            val refreshCookie = Cookie("nclex_refresh", "bad-token")
            every { httpRequest.cookies } returns arrayOf(refreshCookie)
            every { authService.validateAndRotateRefreshToken("bad-token") } throws UnauthorizedException("Invalid refresh token")

            assertThatThrownBy {
                controller.refresh(httpRequest, httpResponse)
            }.isInstanceOf(UnauthorizedException::class.java)
                .hasMessageContaining("Invalid refresh token")
        }

        @Test
        fun `expired refresh token throws UnauthorizedException`() {
            val refreshCookie = Cookie("nclex_refresh", "expired-token")
            every { httpRequest.cookies } returns arrayOf(refreshCookie)
            every { authService.validateAndRotateRefreshToken("expired-token") } throws UnauthorizedException("Refresh token expired")

            assertThatThrownBy {
                controller.refresh(httpRequest, httpResponse)
            }.isInstanceOf(UnauthorizedException::class.java)
                .hasMessageContaining("Refresh token expired")
        }
    }

    // ── me ──────────────────────────────────────────────────────────

    @Nested
    inner class Me {

        @Test
        fun `authenticated returns user info`() {
            val userId = UUID.randomUUID()
            every { httpRequest.getAttribute("userId") } returns userId
            every { httpRequest.getAttribute("userEmail") } returns "test@test.com"
            every { httpRequest.getAttribute("userRole") } returns "USER"
            every { httpRequest.getAttribute("displayName") } returns "Sam"
            every { httpRequest.getAttribute("questionMode") } returns "NGN"
            every { httpRequest.getAttribute("mustChangePassword") } returns true
            every { httpRequest.getAttribute("twoFactorSetupRequired") } returns true
            every { httpRequest.getAttribute("createdAt") } returns java.time.Instant.parse("2026-01-02T03:04:05Z")
            every { httpRequest.getAttribute("privacyNoticeDate") } returns java.time.LocalDate.parse("2027-02-01")

            val result = controller.me(httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            val body = result.body!!
            assertThat(body["authenticated"]).isEqualTo(true)
            assertThat(body["userId"]).isEqualTo(userId.toString())
            assertThat(body["email"]).isEqualTo("test@test.com")
            assertThat(body["role"]).isEqualTo("USER")
            assertThat(body["displayName"]).isEqualTo("Sam")
            assertThat(body["questionMode"]).isEqualTo("NGN")
            assertThat(body["mustChangePassword"]).isEqualTo(true)
            assertThat(body["createdAt"]).isEqualTo("2026-01-02T03:04:05Z")
            assertThat(body["privacyNoticeDate"]).isEqualTo("2027-02-01")
        }

        @Test
        fun `not authenticated returns authenticated false`() {
            every { httpRequest.cookies } returns null
            every { httpRequest.getAttribute("userId") } returns null

            val result = controller.me(httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body!!["authenticated"]).isEqualTo(false)
            assertThat(result.body!!["renewable"]).isEqualTo(false)
        }

        @Test
        fun `not authenticated with a refresh cookie is renewable`() {
            every { httpRequest.getAttribute("userId") } returns null
            every { httpRequest.cookies } returns arrayOf(Cookie("nclex_refresh", "r"))

            val result = controller.me(httpRequest)

            assertThat(result.body!!["authenticated"]).isEqualTo(false)
            assertThat(result.body!!["renewable"]).isEqualTo(true)
        }

        @Test
        fun `wrong type userId returns authenticated false`() {
            every { httpRequest.cookies } returns null
            every { httpRequest.getAttribute("userId") } returns "not-a-uuid"

            val result = controller.me(httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body!!["authenticated"]).isEqualTo(false)
        }
    }

    // ── me - null email/role attributes ──────────────────────────

    @Nested
    inner class MeNullAttributes {

        @Test
        fun `authenticated user with null email and role returns null for those`() {
            val userId = UUID.randomUUID()
            every { httpRequest.getAttribute("userId") } returns userId
            every { httpRequest.getAttribute("userEmail") } returns null
            every { httpRequest.getAttribute("userRole") } returns null
            every { httpRequest.getAttribute("displayName") } returns null
            every { httpRequest.getAttribute("questionMode") } returns null
            every { httpRequest.getAttribute("mustChangePassword") } returns null
            every { httpRequest.getAttribute("twoFactorSetupRequired") } returns null
            every { httpRequest.getAttribute("createdAt") } returns null
            every { httpRequest.getAttribute("privacyNoticeDate") } returns null

            val result = controller.me(httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            val body = result.body!!
            assertThat(body["authenticated"]).isEqualTo(true)
            assertThat(body["userId"]).isEqualTo(userId.toString())
            assertThat(body["email"]).isNull()
            assertThat(body["role"]).isNull()
        }
    }

    // ── DTO data classes ──────────────────────────────────────────

    @Nested
    inner class DTOs {

        @Test
        fun `AuthResponse defaults`() {
            val resp = AuthResponse("msg")
            assertThat(resp.email).isNull()
        }

        @Test
        fun `AuthResponse with email`() {
            val resp = AuthResponse("msg", "e@e.com")
            assertThat(resp.email).isEqualTo("e@e.com")
        }
    }

    // ── pending deletion and password reset ───────────────────────

    @Nested
    inner class AccountRecovery {

        private val user = User(email = "test@test.com", passwordHash = "hash", tokenVersion = 4)

        @BeforeEach
        fun setUpClient() {
            every { httpRequest.remoteAddr } returns "10.0.0.9"
            every { authService.normalizeEmail("Test@Test.com") } returns "test@test.com"
            every { rateLimitService.tryConsumeForgotPasswordIp("10.0.0.9") } returns true
            every { rateLimitService.tryConsumeForgotPasswordEmail("test@test.com") } returns true
            every { accountEmails.available } returns true
        }

        @Test
        fun `refresh refused for an account awaiting deletion sets no cookies`() {
            every { httpRequest.cookies } returns arrayOf(Cookie("nclex_refresh", "old"))
            every { authService.validateAndRotateRefreshToken("old") } throws
                AccountPendingDeletionException.scheduledFor(Instant.parse("2027-01-21T12:00:00Z"))

            assertThatThrownBy { controller.refresh(httpRequest, httpResponse) }
                .isInstanceOf(AccountPendingDeletionException::class.java)
            verify(exactly = 0) { jwtUtil.createToken(any(), any(), any(), any()) }
            verify(exactly = 0) { jwtUtil.addRefreshCookie(any(), any()) }
        }

        @Test
        fun `forgot password answers the same for known and unknown accounts`() {
            every { userRepository.findByEmail("test@test.com") } returnsMany listOf(user, null)
            every { accountEmails.sendPasswordReset(user.id, user.email, 4) } just Runs

            val known = controller.forgotPassword(ForgotPasswordRequest("Test@Test.com"), httpRequest)
            val unknown = controller.forgotPassword(ForgotPasswordRequest("Test@Test.com"), httpRequest)

            assertThat(known.body).isEqualTo(unknown.body)
            assertThat(known.body!!.emailAvailable).isTrue()
            verify(exactly = 1) { accountEmails.sendPasswordReset(any(), any(), any()) }
        }

        @Test
        fun `forgot password is limited before the account is looked up`() {
            every { rateLimitService.tryConsumeForgotPasswordEmail("test@test.com") } returns false

            assertThatThrownBy {
                controller.forgotPassword(ForgotPasswordRequest("Test@Test.com"), httpRequest)
            }.isInstanceOf(RateLimitException::class.java)
            verify(exactly = 0) { userRepository.findByEmail(any()) }
        }

        @Test
        fun `reset password clears both cookies`() {
            every { accountService.resetPassword("tok", "newPassword1") } returns PasswordReset(user, passkeysDeleted = true)
            every { jwtUtil.clearTokenCookie(httpResponse) } just Runs
            every { jwtUtil.clearRefreshCookie(httpResponse) } just Runs

            val result = controller.resetPassword(ResetPasswordRequest("tok", "newPassword1"), httpRequest, httpResponse)

            assertThat(result.statusCode.value()).isEqualTo(200)
            verify { jwtUtil.clearTokenCookie(httpResponse) }
            verify { jwtUtil.clearRefreshCookie(httpResponse) }
            verify { auditLogger.log("AUTH_PASSWORD_RESET", user.id, any(), eq("10.0.0.9"), any()) }
            assertThat(result.body!!.message).contains("passkeys were deleted", "create them again in Settings")
        }

        @Test
        fun `reset password says nothing of passkeys when none were deleted`() {
            every { accountService.resetPassword("tok", "newPassword1") } returns PasswordReset(user, passkeysDeleted = false)
            every { jwtUtil.clearTokenCookie(httpResponse) } just Runs
            every { jwtUtil.clearRefreshCookie(httpResponse) } just Runs

            val result = controller.resetPassword(ResetPasswordRequest("tok", "newPassword1"), httpRequest, httpResponse)

            assertThat(result.body!!.message).isEqualTo("Password reset. Sign in with your new password.")
        }
    }
}
