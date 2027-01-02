package com.nclex.auth

import com.nclex.model.User
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.stereotype.Component

fun HttpServletRequest.refreshCookie(): String? =
    cookies?.find { it.name == JwtUtil.REFRESH_COOKIE_NAME }?.value

/** Gives a browser its session, the same way however the sign-in was proved. */
@Component
class SessionStarter(
    private val authService: AuthService,
    private val jwtUtil: JwtUtil
) {
    fun start(user: User, request: HttpServletRequest, response: HttpServletResponse) {
        // First, as it refuses if the account changed since it was read.
        val refreshToken = authService.createRefreshToken(user)
        // The session this browser held is replaced, so it must not stay valid.
        request.refreshCookie()?.let { authService.deleteRefreshToken(it) }
        val token = jwtUtil.createToken(user.id, user.email, user.role.name, user.tokenVersion)
        jwtUtil.addTokenCookie(response, token)
        jwtUtil.addRefreshCookie(response, refreshToken.token)
    }
}
