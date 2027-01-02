package com.nclex.auth

import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.model.QuestionMode
import com.nclex.model.User
import com.nclex.model.UserRole
import com.nclex.repository.UserRepository
import io.jsonwebtoken.Claims
import io.mockk.*
import jakarta.servlet.FilterChain
import jakarta.servlet.http.Cookie
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Nested
import org.junit.jupiter.api.Test
import org.springframework.mock.web.MockHttpServletRequest
import org.springframework.mock.web.MockHttpServletResponse
import org.springframework.security.core.context.SecurityContextHolder
import java.time.Instant
import java.util.Optional
import java.util.UUID

class JwtCookieFilterTest {

    private val jwtUtil: JwtUtil = mockk()
    private val userRepository: UserRepository = mockk()
    private val filter = JwtCookieFilter(jwtUtil, userRepository, ObjectMapper(), mockk { every { required } returns false })

    private lateinit var request: MockHttpServletRequest
    private lateinit var response: MockHttpServletResponse
    private val filterChain: FilterChain = mockk(relaxed = true)

    @BeforeEach
    fun setUp() {
        SecurityContextHolder.clearContext()
        request = MockHttpServletRequest()
        response = MockHttpServletResponse()
    }

    @AfterEach
    fun tearDown() {
        SecurityContextHolder.clearContext()
    }

    // ── No token ───────────────────────────────────────────────────

    @Nested
    inner class NoToken {

        @Test
        fun `no cookie and no header passes filter without auth`() {
            filter.doFilter(request, response, filterChain)

            verify { filterChain.doFilter(request, response) }
            assertThat(SecurityContextHolder.getContext().authentication).isNull()
        }

        @Test
        fun `empty cookies array passes filter without auth`() {
            request.setCookies() // empty

            filter.doFilter(request, response, filterChain)

            verify { filterChain.doFilter(request, response) }
            assertThat(SecurityContextHolder.getContext().authentication).isNull()
        }
    }

    // ── Cookie token ───────────────────────────────────────────────

    @Nested
    inner class CookieToken {

        @Test
        fun `valid cookie token sets authentication and request attributes`() {
            val userId = UUID.randomUUID()
            val user = User(
                id = userId, email = "test@test.com", passwordHash = "hash", tokenVersion = 5,
                displayName = "Sam", questionMode = QuestionMode.MIXED
            )
            val claims: Claims = mockk(relaxed = true)

            request.setCookies(Cookie("nclex_token", "valid-token"))
            every { jwtUtil.validateToken("valid-token") } returns claims
            every { claims.subject } returns userId.toString()
            every { claims["tokenVersion", Integer::class.java] } returns 5 as Integer
            every { claims["role", String::class.java] } returns "ADMIN"
            every { claims["email", String::class.java] } returns "test@test.com"
            every { userRepository.findById(userId) } returns Optional.of(user)

            filter.doFilter(request, response, filterChain)

            verify { filterChain.doFilter(request, response) }
            assertThat(request.getAttribute("userId")).isEqualTo(userId)
            assertThat(request.getAttribute("userEmail")).isEqualTo("test@test.com")
            assertThat(request.getAttribute("userRole")).isEqualTo("ADMIN")
            assertThat(request.getAttribute("displayName")).isEqualTo("Sam")
            assertThat(request.getAttribute("questionMode")).isEqualTo("MIXED")
            assertThat(SecurityContextHolder.getContext().authentication).isNotNull
            assertThat(SecurityContextHolder.getContext().authentication.principal).isEqualTo(userId)
        }

        @Test
        fun `invalid token passes filter without auth`() {
            request.setCookies(Cookie("nclex_token", "invalid-token"))
            every { jwtUtil.validateToken("invalid-token") } returns null

            filter.doFilter(request, response, filterChain)

            verify { filterChain.doFilter(request, response) }
            assertThat(SecurityContextHolder.getContext().authentication).isNull()
        }

        @Test
        fun `token version mismatch skips auth`() {
            val userId = UUID.randomUUID()
            val user = User(id = userId, email = "test@test.com", passwordHash = "hash", tokenVersion = 10)
            val claims: Claims = mockk(relaxed = true)

            request.setCookies(Cookie("nclex_token", "old-token"))
            every { jwtUtil.validateToken("old-token") } returns claims
            every { claims.subject } returns userId.toString()
            every { claims["tokenVersion", Integer::class.java] } returns 5 as Integer
            every { userRepository.findById(userId) } returns Optional.of(user)

            filter.doFilter(request, response, filterChain)

            verify { filterChain.doFilter(request, response) }
            assertThat(SecurityContextHolder.getContext().authentication).isNull()
        }

        @Test
        fun `deactivated user skips auth even when token version matches`() {
            val userId = UUID.randomUUID()
            val user = User(
                id = userId, email = "test@test.com", passwordHash = "hash", tokenVersion = 5,
                deletionRequestedAt = Instant.now()
            )
            val claims: Claims = mockk(relaxed = true)

            request.setCookies(Cookie("nclex_token", "valid-token"))
            every { jwtUtil.validateToken("valid-token") } returns claims
            every { claims.subject } returns userId.toString()
            every { claims["tokenVersion", Integer::class.java] } returns 5 as Integer
            every { claims["role", String::class.java] } returns "USER"
            every { claims["email", String::class.java] } returns "test@test.com"
            every { userRepository.findById(userId) } returns Optional.of(user)

            filter.doFilter(request, response, filterChain)

            verify { filterChain.doFilter(request, response) }
            assertThat(SecurityContextHolder.getContext().authentication).isNull()
            assertThat(request.getAttribute("userId")).isNull()
        }

        @Test
        fun `a user waiting for approval skips auth`() {
            val userId = UUID.randomUUID()
            val user = User(id = userId, email = "test@test.com", passwordHash = "hash", approvedAt = null)
            val claims: Claims = mockk(relaxed = true)

            request.setCookies(Cookie("nclex_token", "valid-token"))
            every { jwtUtil.validateToken("valid-token") } returns claims
            every { claims.subject } returns userId.toString()
            every { claims["tokenVersion", Integer::class.java] } returns 0 as Integer
            every { userRepository.findById(userId) } returns Optional.of(user)

            filter.doFilter(request, response, filterChain)

            verify { filterChain.doFilter(request, response) }
            assertThat(SecurityContextHolder.getContext().authentication).isNull()
        }

        @Test
        fun `user not found in DB skips auth`() {
            val userId = UUID.randomUUID()
            val claims: Claims = mockk(relaxed = true)

            request.setCookies(Cookie("nclex_token", "orphan-token"))
            every { jwtUtil.validateToken("orphan-token") } returns claims
            every { claims.subject } returns userId.toString()
            every { claims["tokenVersion", Integer::class.java] } returns 0 as Integer
            every { userRepository.findById(userId) } returns Optional.empty()

            filter.doFilter(request, response, filterChain)

            verify { filterChain.doFilter(request, response) }
            assertThat(SecurityContextHolder.getContext().authentication).isNull()
        }

        @Test
        fun `null tokenVersion defaults to 0`() {
            val userId = UUID.randomUUID()
            val user = User(id = userId, email = "test@test.com", passwordHash = "hash", tokenVersion = 0)
            val claims: Claims = mockk(relaxed = true)

            request.setCookies(Cookie("nclex_token", "token"))
            every { jwtUtil.validateToken("token") } returns claims
            every { claims.subject } returns userId.toString()
            every { claims["tokenVersion", Integer::class.java] } returns null
            every { claims["role", String::class.java] } returns null
            every { claims["email", String::class.java] } returns null
            every { userRepository.findById(userId) } returns Optional.of(user)

            filter.doFilter(request, response, filterChain)

            assertThat(request.getAttribute("userRole")).isEqualTo("USER")
            assertThat(request.getAttribute("userEmail")).isEqualTo("")
        }
    }

    // ── Bearer token ───────────────────────────────────────────────

    @Nested
    inner class BearerToken {

        @Test
        fun `valid Bearer header sets auth when no cookie`() {
            val userId = UUID.randomUUID()
            val user = User(id = userId, email = "test@test.com", passwordHash = "hash", tokenVersion = 0)
            val claims: Claims = mockk(relaxed = true)

            request.addHeader("Authorization", "Bearer bearer-token-value")
            every { jwtUtil.validateToken("bearer-token-value") } returns claims
            every { claims.subject } returns userId.toString()
            every { claims["tokenVersion", Integer::class.java] } returns 0 as Integer
            every { claims["role", String::class.java] } returns "USER"
            every { claims["email", String::class.java] } returns "test@test.com"
            every { userRepository.findById(userId) } returns Optional.of(user)

            filter.doFilter(request, response, filterChain)

            verify { filterChain.doFilter(request, response) }
            assertThat(SecurityContextHolder.getContext().authentication).isNotNull
        }

        @Test
        fun `non-Bearer Authorization header ignored`() {
            request.addHeader("Authorization", "Basic dXNlcjpwYXNz")

            filter.doFilter(request, response, filterChain)

            verify { filterChain.doFilter(request, response) }
            assertThat(SecurityContextHolder.getContext().authentication).isNull()
        }
    }

    // ── Cookie extraction edge cases ──────────────────────────────

    @Nested
    inner class CookieExtractionEdgeCases {

        @Test
        fun `cookies array with no nclex_token falls through to header`() {
            val userId = UUID.randomUUID()
            val user = User(id = userId, email = "test@test.com", passwordHash = "hash", tokenVersion = 0)
            val claims: Claims = mockk(relaxed = true)

            // Cookies present but none named nclex_token
            request.setCookies(Cookie("other_cookie", "value"))
            request.addHeader("Authorization", "Bearer header-token")

            every { jwtUtil.validateToken("header-token") } returns claims
            every { claims.subject } returns userId.toString()
            every { claims["tokenVersion", Integer::class.java] } returns 0 as Integer
            every { claims["role", String::class.java] } returns "USER"
            every { claims["email", String::class.java] } returns "test@test.com"
            every { userRepository.findById(userId) } returns Optional.of(user)

            filter.doFilter(request, response, filterChain)

            // Should authenticate via the Bearer header fallback
            assertThat(SecurityContextHolder.getContext().authentication).isNotNull
            assertThat(request.getAttribute("userId")).isEqualTo(userId)
        }

        @Test
        fun `Authorization header without Bearer prefix is ignored`() {
            request.addHeader("Authorization", "Token some-token")

            filter.doFilter(request, response, filterChain)

            assertThat(SecurityContextHolder.getContext().authentication).isNull()
        }

        @Test
        fun `null Authorization header with no cookies returns null token`() {
            // No cookies, no header
            filter.doFilter(request, response, filterChain)

            assertThat(SecurityContextHolder.getContext().authentication).isNull()
        }
    }

    // ── Exception handling ─────────────────────────────────────────

    @Nested
    inner class ExceptionHandling {

        @Test
        fun `exception during token processing continues filter chain`() {
            request.setCookies(Cookie("nclex_token", "bad"))
            every { jwtUtil.validateToken("bad") } throws RuntimeException("JWT error")

            filter.doFilter(request, response, filterChain)

            verify { filterChain.doFilter(request, response) }
            assertThat(SecurityContextHolder.getContext().authentication).isNull()
        }
    }

    // ── Temporary password and view-as ─────────────────────────────

    @Nested
    inner class Restricted {
        private val adminId = UUID.randomUUID()
        private val admin = User(id = adminId, email = "admin@test.com", passwordHash = "h", role = UserRole.ADMIN)
        private val student = User(email = "student@test.com", passwordHash = "h")

        @BeforeEach
        fun signedInAdmin() {
            val claims: Claims = mockk(relaxed = true)
            every { claims.subject } returns adminId.toString()
            every { claims["tokenVersion", Integer::class.java] } returns null
            every { claims["role", String::class.java] } returns "ADMIN"
            every { claims["email", String::class.java] } returns "admin@test.com"
            every { jwtUtil.validateToken("login") } returns claims
            every { userRepository.findById(adminId) } returns Optional.of(admin)
            every { userRepository.findById(student.id) } returns Optional.of(student)
            request.setCookies(Cookie("nclex_token", "login"))
            request.method = "GET"
            request.requestURI = "/api/flags"
        }

        private fun viewing(token: String = "view") {
            val claims: Claims = mockk()
            every { claims.subject } returns student.id.toString()
            every { claims["adminId"] } returns adminId.toString()
            every { jwtUtil.validateViewAsToken("view") } returns claims
            every { jwtUtil.validateViewAsToken("bad") } returns null
            request.addHeader("X-View-As", token)
        }

        private fun assertRefused(error: String) {
            filter.doFilter(request, response, filterChain)

            assertThat(response.status).isEqualTo(403)
            assertThat(response.contentAsString).contains("\"error\":\"$error\"")
            assertThat(SecurityContextHolder.getContext().authentication).isNull()
            verify(exactly = 0) { filterChain.doFilter(any(), any()) }
        }

        @Test
        fun `a temporary password allows only choosing a new one`() {
            admin.mustChangePassword = true
            assertRefused("PasswordChangeRequired")
        }

        @Test
        fun `a temporary password can be changed`() {
            admin.mustChangePassword = true
            request.method = "PUT"
            request.requestURI = "/api/account/password"

            filter.doFilter(request, response, filterChain)

            verify { filterChain.doFilter(request, response) }
            assertThat(request.getAttribute("mustChangePassword")).isEqualTo(true)
        }

        @Test
        fun `view as runs the request as the student`() {
            viewing()

            filter.doFilter(request, response, filterChain)

            verify { filterChain.doFilter(request, response) }
            val auth = SecurityContextHolder.getContext().authentication
            assertThat(auth.principal).isEqualTo(student.id)
            assertThat(auth.authorities.map { it.authority }).containsExactly("ROLE_USER")
            assertThat(request.getAttribute("userEmail")).isEqualTo("student@test.com")
            assertThat(request.getAttribute("viewAsAdminId")).isEqualTo(adminId)
        }

        @Test
        fun `view as refuses anything but reading`() {
            viewing()
            request.method = "POST"
            assertRefused("ViewAsReadOnly")
        }

        @Test
        fun `a bad view as token is refused rather than run as the admin`() {
            viewing("bad")
            assertRefused("ViewAsExpired")
        }

        @Test
        fun `a failed student lookup is refused rather than run as the admin`() {
            viewing()
            every { userRepository.findById(student.id) } throws RuntimeException("database down")
            assertRefused("ViewAsExpired")
        }
    }
}
