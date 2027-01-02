package com.nclex.auth

import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.exception.ErrorResponse
import com.nclex.model.User
import com.nclex.model.UserRole
import com.nclex.repository.UserRepository
import com.nclex.twofactor.TwoFactorPolicy
import jakarta.servlet.FilterChain
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.slf4j.MDC
import org.springframework.http.HttpStatus
import org.springframework.http.MediaType
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken
import org.springframework.security.core.authority.SimpleGrantedAuthority
import org.springframework.security.core.context.SecurityContextHolder
import org.springframework.stereotype.Component
import org.springframework.web.filter.OncePerRequestFilter
import org.springframework.web.util.UrlPathHelper
import java.util.UUID

/** Carries an admin's view-as token; the request then runs as that student, read-only. */
const val VIEW_AS_HEADER = "X-View-As"

/** Set to the admin's id on a view-as request, so that its audit rows aren't the student's own doing. */
const val VIEW_AS_ADMIN_ATTRIBUTE = "viewAsAdminId"

// The only exam reads that never choose and record a question.
private val VIEWABLE_EXAM_PATHS = setOf("/api/exam/current", "/api/exam/history")

private enum class Refusal(val error: String, val message: String) {
    PASSWORD_CHANGE_REQUIRED("PasswordChangeRequired", "Choose a new password to continue."),
    TWO_FACTOR_SETUP_REQUIRED("TwoFactorSetupRequired", "Set up two-factor sign-in to continue."),
    VIEW_AS_EXPIRED("ViewAsExpired", "This view of the student has ended. Start it again from the admin page."),
    VIEW_AS_READ_ONLY("ViewAsReadOnly", "You are viewing as a student, so nothing can be changed.")
}

private class Login(val user: User, val email: String, val role: String)

@Component
class JwtCookieFilter(
    private val jwtUtil: JwtUtil,
    private val userRepository: UserRepository,
    private val objectMapper: ObjectMapper,
    private val twoFactorPolicy: TwoFactorPolicy
) : OncePerRequestFilter() {

    override fun doFilterInternal(
        request: HttpServletRequest,
        response: HttpServletResponse,
        filterChain: FilterChain
    ) {
        try {
            val refusal = login(request)?.let { admit(request, it) }
            if (refusal != null) refuse(response, refusal) else filterChain.doFilter(request, response)
        } finally {
            MDC.remove("userId")
        }
    }

    private fun login(request: HttpServletRequest): Login? {
        try {
            val claims = extractToken(request)?.let { jwtUtil.validateToken(it) } ?: return null
            val userId = UUID.fromString(claims.subject)
            val tokenVersion = claims["tokenVersion", Integer::class.java]?.toInt() ?: 0

            // Verify token version matches current user version, and the account may be used
            val user = userRepository.findById(userId).orElse(null) ?: return null
            if (user.tokenVersion != tokenVersion || user.deactivated || user.waitingForApproval) return null
            return Login(
                user,
                email = claims["email", String::class.java] ?: "",
                role = claims["role", String::class.java] ?: "USER"
            )
        } catch (e: Exception) {
            logger.debug("JWT processing failed: ${e.message}")
            return null
        }
    }

    /** Signs the request in, as the student on a view-as request, unless it has to be refused. */
    private fun admit(request: HttpServletRequest, login: Login): Refusal? {
        // Decoded and normalised, as the handlers are matched.
        val path = UrlPathHelper.defaultInstance.getPathWithinApplication(request)
        // Only someone who hasn't set it up depends on the site's setting, so only then is it read.
        val setupNeeded = login.user.twoFactorAt == null && twoFactorPolicy.required
        gate(login.user, setupNeeded, request.method, path)?.let { return it }

        val viewAs = request.getHeader(VIEW_AS_HEADER)
        if (viewAs == null) {
            signIn(request, login.user, login.email, login.role, setupNeeded)
            return null
        }
        // Every way out of here leaves the request signed out or the student's, never the admin's.
        val student = viewedStudent(viewAs, login.user) ?: return Refusal.VIEW_AS_EXPIRED
        if (request.method != "GET" || !openToViewAs(path)) return Refusal.VIEW_AS_READ_ONLY
        request.setAttribute(VIEW_AS_ADMIN_ATTRIBUTE, login.user.id)
        // The admin has passed their own gate, and the student's is not theirs to pass.
        signIn(request, student, student.email, UserRole.USER.name, setupNeeded = false)
        return null
    }

    // One thing at a time: a temporary password is replaced before two-factor sign-in is set up.
    private fun gate(user: User, setupNeeded: Boolean, method: String, path: String): Refusal? = when {
        user.mustChangePassword ->
            Refusal.PASSWORD_CHANGE_REQUIRED.takeUnless { openWithTemporaryPassword(method, path) }
        setupNeeded ->
            Refusal.TWO_FACTOR_SETUP_REQUIRED.takeUnless { openDuringTwoFactorSetup(method, path) }
        else -> null
    }

    private fun viewedStudent(token: String, admin: User): User? = try {
        jwtUtil.validateViewAsToken(token)
            ?.takeIf { admin.role == UserRole.ADMIN && it[JwtUtil.ADMIN_ID_CLAIM] == admin.id.toString() }
            ?.let { userRepository.findById(UUID.fromString(it.subject)).orElse(null) }
            // They may have been made an admin since the token was issued.
            ?.takeIf { it.role == UserRole.USER }
    } catch (e: Exception) {
        logger.debug("View-as processing failed: ${e.message}")
        null
    }

    private fun signIn(request: HttpServletRequest, user: User, email: String, role: String, setupNeeded: Boolean) {
        val authorities = listOf(SimpleGrantedAuthority("ROLE_$role"))
        val auth = UsernamePasswordAuthenticationToken(user.id, null, authorities)
        SecurityContextHolder.getContext().authentication = auth

        // Set request attributes for controllers
        request.setAttribute("userId", user.id)
        request.setAttribute("userEmail", email)
        request.setAttribute("userRole", role)
        request.setAttribute("displayName", user.displayName)
        request.setAttribute("questionMode", user.questionMode.name)
        request.setAttribute("mustChangePassword", user.mustChangePassword)
        request.setAttribute("twoFactorSetupRequired", setupNeeded)
        request.setAttribute("createdAt", user.createdAt)
        request.setAttribute("privacyNoticeDate", user.privacyNoticeDate)

        // MDC for structured logging
        MDC.put("userId", user.id.toString())
    }

    private fun openWithTemporaryPassword(method: String, path: String): Boolean =
        openToAnySession(path) || (method == "PUT" && path == "/api/account/password")

    private fun openDuringTwoFactorSetup(method: String, path: String): Boolean =
        openToAnySession(path) || path.isUnder("/api/account/two-factor") ||
            (path == "/api/account/passkeys" && method in setOf("GET", "POST")) ||
            (path == "/api/account/passkeys/options" && method == "POST")

    private fun openToAnySession(path: String): Boolean =
        !path.isUnder("/api") || path.isUnder("/api/auth") || path.isUnder("/api/errors") ||
            path == "/api/health" || path == "/api/account/cancel-deletion"

    private fun openToViewAs(path: String): Boolean =
        listOf("/api/admin", "/api/auth", "/api/account").none { path.isUnder(it) } &&
            (!path.isUnder("/api/exam") || path in VIEWABLE_EXAM_PATHS)

    private fun String.isUnder(prefix: String) = this == prefix || startsWith("$prefix/")

    private fun refuse(response: HttpServletResponse, refusal: Refusal) {
        response.status = HttpStatus.FORBIDDEN.value()
        response.contentType = MediaType.APPLICATION_JSON_VALUE
        val requestId = MDC.get("requestId") ?: UUID.randomUUID().toString()
        objectMapper.writeValue(response.outputStream, ErrorResponse(refusal.error, refusal.message, requestId))
    }

    private fun extractToken(request: HttpServletRequest): String? {
        // Try cookie first
        request.cookies?.find { it.name == JwtUtil.COOKIE_NAME }?.let {
            return it.value
        }
        // Fallback to Authorization header
        val header = request.getHeader("Authorization")
        if (header != null && header.startsWith("Bearer ")) {
            return header.substring(7)
        }
        return null
    }
}
