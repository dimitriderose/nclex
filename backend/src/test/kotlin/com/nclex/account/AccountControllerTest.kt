package com.nclex.account

import com.nclex.audit.AuditLogger
import com.nclex.auth.AuthService
import com.nclex.auth.JwtUtil
import com.nclex.config.RateLimitService
import com.nclex.email.AccountEmails
import com.nclex.exception.RateLimitException
import com.nclex.exception.ValidationException
import com.nclex.model.QuestionMode
import com.nclex.model.RefreshToken
import com.nclex.model.User
import io.mockk.*
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.mock.web.MockHttpServletRequest
import org.springframework.mock.web.MockHttpServletResponse
import java.time.Instant

class AccountControllerTest {

    private val accountService: AccountService = mockk()
    private val authService: AuthService = mockk()
    private val jwtUtil = JwtUtil("a".repeat(64), 60_000, 60_000)
    private val rateLimitService: RateLimitService = mockk()
    private val auditLogger: AuditLogger = mockk(relaxed = true)
    private val accountEmails: AccountEmails = mockk(relaxUnitFun = true)
    private val controller =
        AccountController(accountService, authService, jwtUtil, rateLimitService, auditLogger, accountEmails)

    private val user = User(email = "test@test.com", passwordHash = "hash")
    private val request = MockHttpServletRequest().apply { setAttribute("userId", user.id) }
    private val response = MockHttpServletResponse()

    @BeforeEach
    fun setUp() {
        every { rateLimitService.tryConsumePasswordCheck(user.id.toString()) } returns true
        every { rateLimitService.tryConsumeLogin(any()) } returns true
    }

    @Test
    fun `changePassword sets fresh cookies`() {
        every { accountService.changePassword(user.id, "old", "newPassword1") } returns user
        every { authService.createRefreshToken(user) } returns
            RefreshToken(userId = user.id, token = "fresh", expiresAt = Instant.now())

        controller.changePassword(ChangePasswordRequest("old", "newPassword1"), request, response)

        assertThat(response.getHeaders("Set-Cookie")).hasSize(2)
        assertThat(response.getHeaders("Set-Cookie")[1]).startsWith("nclex_refresh=fresh")
    }

    @Test
    fun `changePassword is rate limited per user`() {
        every { rateLimitService.tryConsumePasswordCheck(user.id.toString()) } returns false

        assertThatThrownBy {
            controller.changePassword(ChangePasswordRequest("old", "newPassword1"), request, response)
        }.isInstanceOf(RateLimitException::class.java)
        verify { accountService wasNot Called }
    }

    @Test
    fun `requestDeletion emails the link and clears cookies`() {
        val at = Instant.now().plusSeconds(60)
        user.deletionScheduledAt = at
        every { accountService.requestDeletion(user.id, user.email) } returns user
        every { accountEmails.available } returns false

        val result = controller.requestDeletion(DeleteAccountRequest(user.email), request, response)

        assertThat(result.body).isEqualTo(DeleteAccountResponse(at, false))
        assertThat(response.getHeaders("Set-Cookie")).allMatch { it.contains("Max-Age=0") }.hasSize(2)
        verify { accountEmails.sendDeletionConfirmation(user.id, user.email, at) }
    }

    @Test
    fun `cancelDeletion accepts a token or credentials`() {
        every { accountService.cancelDeletion("tok") } returns user
        every { accountService.cancelDeletion(user.email, "password1") } returns user

        controller.cancelDeletion(CancelDeletionRequest(token = "tok"), request)
        controller.cancelDeletion(CancelDeletionRequest(email = user.email, password = "password1"), request)

        verify { accountService.cancelDeletion("tok") }
        verify { accountService.cancelDeletion(user.email, "password1") }
    }

    @Test
    fun `cancelDeletion needs a complete request and is rate limited`() {
        listOf(CancelDeletionRequest(), CancelDeletionRequest(email = user.email)).forEach {
            assertThatThrownBy { controller.cancelDeletion(it, request) }.isInstanceOf(ValidationException::class.java)
        }
        every { rateLimitService.tryConsumeLogin(any()) } returns false
        assertThatThrownBy { controller.cancelDeletion(CancelDeletionRequest(token = "tok"), request) }
            .isInstanceOf(RateLimitException::class.java)
    }

    @Test
    fun `changeEmail notifies the old address and sets fresh cookies`() {
        user.email = "new@test.com"
        every { accountService.changeEmail(user.id, "old", "new@test.com") } returns
            EmailChange(user, "test@test.com")
        every { authService.createRefreshToken(user) } returns
            RefreshToken(userId = user.id, token = "fresh", expiresAt = Instant.now())
        every { accountEmails.available } returns false

        val result = controller.changeEmail(ChangeEmailRequest("old", "new@test.com"), request, response)

        assertThat(result.body!!.email).isEqualTo("new@test.com")
        assertThat(result.body!!.emailAvailable).isFalse()
        assertThat(response.getHeaders("Set-Cookie")).hasSize(2)
        verifyOrder {
            auditLogger.log("AUTH_EMAIL_CHANGED", user.id, ipAddress = any())
            authService.createRefreshToken(user)
        }
        verify { accountEmails.sendEmailChanged(user.id, "test@test.com") }
    }

    @Test
    fun `changeEmail is rate limited per user`() {
        every { rateLimitService.tryConsumePasswordCheck(user.id.toString()) } returns false

        assertThatThrownBy {
            controller.changeEmail(ChangeEmailRequest("old", "new@test.com"), request, response)
        }.isInstanceOf(RateLimitException::class.java)
        verify { accountService wasNot Called }
    }

    @Test
    fun `profile and question mode return what was saved`() {
        user.displayName = "Sam"
        user.questionMode = QuestionMode.MIXED
        every { accountService.updateDisplayName(user.id, " Sam ") } returns user
        every { accountService.updateQuestionMode(user.id, "MIXED") } returns user

        assertThat(controller.updateProfile(ProfileRequest(" Sam "), request).body).isEqualTo(ProfileResponse("Sam"))
        assertThat(controller.updateQuestionMode(QuestionModeRequest("MIXED"), request).body)
            .isEqualTo(QuestionModeResponse(QuestionMode.MIXED))
    }
}
