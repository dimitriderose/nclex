package com.nclex.auth

import com.fasterxml.jackson.databind.JsonNode
import com.nclex.account.AccountService
import com.nclex.audit.AuditLogger
import com.nclex.config.RateLimitService
import com.nclex.config.resolveClientIp
import com.nclex.email.AccountEmails
import com.nclex.exception.NclexException
import com.nclex.exception.RateLimitException
import com.nclex.exception.SecondStepExpiredException
import com.nclex.exception.UnauthorizedException
import com.nclex.exception.WrongCodeException
import com.nclex.model.User
import com.nclex.passkey.CeremonyOptions
import com.nclex.passkey.PasskeyService
import com.nclex.repository.UserRepository
import com.nclex.twofactor.SecondStep
import com.nclex.twofactor.TwoFactorSignIn
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import jakarta.validation.Valid
import jakarta.validation.constraints.AssertTrue
import jakarta.validation.constraints.Email
import jakarta.validation.constraints.Size
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*
import java.util.UUID

data class RegisterRequest(
    @field:Email(message = "Invalid email format")
    val email: String,
    @field:Size(min = 8, max = 72, message = "Password must be between 8 and 72 characters")
    val password: String,
    // Only checked, never stored.
    @field:AssertTrue(message = AGE_REQUIRED)
    val ageConfirmed: Boolean = false,
    /** From the private sign-up link; only needed when new accounts are approved by an admin. */
    val signUpCode: String? = null
)

// The refresh is for a sign-up page opened before the box existed.
const val AGE_REQUIRED = "Confirm that you are 18 or older to create an account. If you don't see a box for this, refresh the page."

data class LoginRequest(
    @field:Email(message = "Invalid email format")
    val email: String,
    val password: String
)

// Nullable, so a missing value fails like any other bad passkey.
data class PasskeyLoginRequest(
    val ceremonyId: String? = null,
    val credential: JsonNode? = null
)

// Nullable, so a missing value is refused like a wrong one.
data class SecondStepRequest(
    val ticket: String? = null,
    val code: String? = null
)

data class ForgotPasswordRequest(
    @field:Email(message = "Invalid email format")
    val email: String
)

data class ResetPasswordRequest(
    val token: String,
    val newPassword: String
)

data class ForgotPasswordResponse(
    val message: String,
    val emailAvailable: Boolean
)

data class AuthResponse(
    val message: String,
    val email: String? = null,
    /** The account was made but cannot be used yet, and no session was started. */
    val waitingForApproval: Boolean = false,
    /** The password was right but a code or passkey is still needed, so no session was started. */
    val secondStep: SecondStep? = null
)

data class SignUpInfo(val linkRequired: Boolean)

@RestController
@RequestMapping("/api/auth")
class AuthController(
    private val authService: AuthService,
    private val jwtUtil: JwtUtil,
    private val rateLimitService: RateLimitService,
    private val auditLogger: AuditLogger,
    private val userRepository: UserRepository,
    private val accountService: AccountService,
    private val accountEmails: AccountEmails,
    private val passkeyService: PasskeyService,
    private val signUpService: SignUpService,
    private val twoFactorSignIn: TwoFactorSignIn,
    private val sessions: SessionStarter
) {

    /** For the sign-in page: whether creating an account needs the private link. */
    @GetMapping("/signup")
    fun signUpInfo(): ResponseEntity<SignUpInfo> =
        ResponseEntity.ok(SignUpInfo(signUpService.approvalRequired))

    @PostMapping("/register")
    fun register(
        @Valid @RequestBody request: RegisterRequest,
        httpRequest: HttpServletRequest,
        response: HttpServletResponse
    ): ResponseEntity<AuthResponse> {
        val clientIp = resolveClientIp(httpRequest)
        if (!rateLimitService.tryConsumeRegister(clientIp)) {
            throw RateLimitException("Registration rate limit exceeded. Try again later.")
        }

        val user = authService.register(request.email, request.password, request.signUpCode)
        if (user.waitingForApproval) {
            auditLogger.log("USER_REGISTERED", user.id, ipAddress = clientIp)
            // Not 200: the app must not treat this as a sign-in.
            return ResponseEntity.accepted()
                .body(AuthResponse("Your account is waiting for approval.", user.email, waitingForApproval = true))
        }
        sessions.start(user, httpRequest, response)

        auditLogger.log("USER_REGISTERED", user.id, ipAddress = clientIp)

        return ResponseEntity.ok(AuthResponse("Registration successful", user.email))
    }

    @PostMapping("/login")
    fun login(
        @Valid @RequestBody request: LoginRequest,
        httpRequest: HttpServletRequest,
        response: HttpServletResponse
    ): ResponseEntity<AuthResponse> {
        val clientIp = resolveClientIp(httpRequest)
        if (!rateLimitService.tryConsumeLogin(clientIp)) {
            throw RateLimitException("Login rate limit exceeded. Try again later.")
        }

        val user = authService.login(request.email, request.password)
        if (user.twoFactorAt != null) {
            // Not 200: the app must not treat this as a sign-in.
            return ResponseEntity.accepted().body(
                AuthResponse("One more step to sign in.", user.email, secondStep = twoFactorSignIn.begin(user))
            )
        }
        sessions.start(user, httpRequest, response)

        auditLogger.log("USER_LOGIN", user.id, ipAddress = clientIp)

        return ResponseEntity.ok(AuthResponse("Login successful", user.email))
    }

    @PostMapping("/second-step")
    fun secondStep(
        @RequestBody request: SecondStepRequest,
        httpRequest: HttpServletRequest,
        response: HttpServletResponse
    ): ResponseEntity<AuthResponse> =
        finishSignIn("app", httpRequest, response) { twoFactorSignIn.withCode(request.ticket, request.code, it) }

    @PostMapping("/second-step/recovery")
    fun secondStepRecovery(
        @RequestBody request: SecondStepRequest,
        httpRequest: HttpServletRequest,
        response: HttpServletResponse
    ): ResponseEntity<AuthResponse> =
        finishSignIn("recovery_code", httpRequest, response) {
            twoFactorSignIn.withRecoveryCode(request.ticket, request.code, it)
        }

    private fun finishSignIn(
        method: String,
        httpRequest: HttpServletRequest,
        response: HttpServletResponse,
        check: (clientIp: String) -> User
    ): ResponseEntity<AuthResponse> {
        val clientIp = resolveClientIp(httpRequest)
        if (!rateLimitService.tryConsumeSecondStepIp(clientIp)) {
            throw RateLimitException("Login rate limit exceeded. Try again later.")
        }

        val user = try {
            check(clientIp)
        } catch (e: WrongCodeException) {
            // Here, as the check's transaction has been rolled back.
            auditLogger.log("AUTH_SECOND_STEP_FAILED", e.userId, metadata = mapOf("method" to method), ipAddress = clientIp)
            throw e
        } catch (e: SecondStepExpiredException) {
            throw e
        } catch (e: NclexException) {
            // The address's limit counts wrong tries only.
            rateLimitService.refundSecondStepIp(clientIp)
            throw e
        }
        rateLimitService.refundSecondStepIp(clientIp)
        sessions.start(user, httpRequest, response)

        auditLogger.log("USER_LOGIN", user.id, metadata = mapOf("method" to method), ipAddress = clientIp)

        return ResponseEntity.ok(AuthResponse("Login successful", user.email))
    }

    @PostMapping("/passkey/options")
    fun passkeyOptions(httpRequest: HttpServletRequest): ResponseEntity<CeremonyOptions> {
        if (!rateLimitService.tryConsumePasskeyOptions(resolveClientIp(httpRequest))) {
            throw RateLimitException("Too many sign-in attempts. Try again later.")
        }
        return ResponseEntity.ok(passkeyService.startSignIn())
    }

    @PostMapping("/passkey/login")
    fun passkeyLogin(
        @RequestBody request: PasskeyLoginRequest,
        httpRequest: HttpServletRequest,
        response: HttpServletResponse
    ): ResponseEntity<AuthResponse> {
        val clientIp = resolveClientIp(httpRequest)
        if (!rateLimitService.tryConsumePasskeyLogin(clientIp)) {
            throw RateLimitException("Login rate limit exceeded. Try again later.")
        }

        val user = passkeyService.signIn(request.ceremonyId, request.credential)
        sessions.start(user, httpRequest, response)

        auditLogger.log("USER_LOGIN", user.id, metadata = mapOf("method" to "passkey"), ipAddress = clientIp)

        return ResponseEntity.ok(AuthResponse("Login successful", user.email))
    }

    @PostMapping("/logout")
    fun logout(
        httpRequest: HttpServletRequest,
        response: HttpServletResponse
    ): ResponseEntity<AuthResponse> {
        val tokenOwner = httpRequest.refreshToken()?.let { authService.deleteRefreshToken(it) }
        // The access token may have expired, leaving only the refresh token to say who this was.
        (httpRequest.getAttribute("userId") as? UUID ?: tokenOwner)?.let {
            auditLogger.log("USER_LOGOUT", it, ipAddress = resolveClientIp(httpRequest))
        }

        jwtUtil.clearTokenCookie(response)
        jwtUtil.clearRefreshCookie(response)
        return ResponseEntity.ok(AuthResponse("Logged out successfully"))
    }

    @PostMapping("/refresh")
    fun refresh(
        httpRequest: HttpServletRequest,
        response: HttpServletResponse
    ): ResponseEntity<AuthResponse> {
        val refreshToken = httpRequest.refreshToken()
            ?: throw UnauthorizedException("No refresh token provided")

        val session = authService.validateAndRotateRefreshToken(refreshToken)
        val user = session.user

        val accessToken = jwtUtil.createToken(user.id, user.email, user.role.name, user.tokenVersion)
        jwtUtil.addTokenCookie(response, accessToken)
        jwtUtil.addRefreshCookie(response, session.refreshToken.token)

        return ResponseEntity.ok(AuthResponse("Token refreshed", user.email))
    }

    @PostMapping("/forgot-password")
    fun forgotPassword(
        @Valid @RequestBody request: ForgotPasswordRequest,
        httpRequest: HttpServletRequest
    ): ResponseEntity<ForgotPasswordResponse> {
        val clientIp = resolveClientIp(httpRequest)
        val email = authService.normalizeEmail(request.email)
        // Both limits apply before the account lookup, so a 429 says nothing about whether it exists.
        if (!rateLimitService.tryConsumeForgotPasswordIp(clientIp) ||
            !rateLimitService.tryConsumeForgotPasswordEmail(email)
        ) {
            throw RateLimitException("Too many password reset requests. Try again later.")
        }

        val user = userRepository.findByEmail(email)
        if (user != null) {
            accountEmails.sendPasswordReset(user.id, user.email, user.tokenVersion)
        }
        // Logged for unknown addresses too (without a user), to keep response times alike.
        auditLogger.log("AUTH_PASSWORD_RESET_REQUESTED", user?.id, ipAddress = clientIp)

        return ResponseEntity.ok(
            ForgotPasswordResponse(
                "If an account exists for that email, a password reset link has been sent.",
                accountEmails.available
            )
        )
    }

    @PostMapping("/reset-password")
    fun resetPassword(
        @RequestBody request: ResetPasswordRequest,
        httpRequest: HttpServletRequest,
        response: HttpServletResponse
    ): ResponseEntity<AuthResponse> {
        val (user, passkeysDeleted) = accountService.resetPassword(request.token, request.newPassword)
        jwtUtil.clearTokenCookie(response)
        jwtUtil.clearRefreshCookie(response)
        auditLogger.log("AUTH_PASSWORD_RESET", user.id, ipAddress = resolveClientIp(httpRequest))
        val about = if (passkeysDeleted) " Any passkeys were deleted; you can create them again in Settings." else ""
        return ResponseEntity.ok(AuthResponse("Password reset. Sign in with your new password.$about"))
    }

    @GetMapping("/me")
    fun me(httpRequest: HttpServletRequest): ResponseEntity<Map<String, Any?>> {
        val userId = httpRequest.getAttribute("userId") as? java.util.UUID
            ?: return ResponseEntity.ok(
                mapOf(
                    "authenticated" to false,
                    // Tells the client whether calling /refresh could help.
                    "renewable" to (httpRequest.refreshToken() != null)
                )
            )
        val email = httpRequest.getAttribute("userEmail") as? String
        val role = httpRequest.getAttribute("userRole") as? String
        return ResponseEntity.ok(
            mapOf(
                "authenticated" to true,
                "userId" to userId.toString(),
                "email" to email,
                "role" to role,
                "displayName" to httpRequest.getAttribute("displayName") as? String,
                "questionMode" to httpRequest.getAttribute("questionMode") as? String,
                "mustChangePassword" to (httpRequest.getAttribute("mustChangePassword") == true),
                "twoFactorSetupRequired" to (httpRequest.getAttribute("twoFactorSetupRequired") == true),
                "createdAt" to httpRequest.getAttribute("createdAt")?.toString(),
                "privacyNoticeDate" to httpRequest.getAttribute("privacyNoticeDate")?.toString()
            )
        )
    }

    private fun HttpServletRequest.refreshToken(): String? = refreshCookie()
}
