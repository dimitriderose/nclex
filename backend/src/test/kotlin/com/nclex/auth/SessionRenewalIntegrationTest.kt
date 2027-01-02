package com.nclex.auth

import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.admin.AdminService
import com.nclex.exception.UnauthorizedException
import com.nclex.model.User
import com.nclex.repository.UserRepository
import io.jsonwebtoken.Jwts
import io.jsonwebtoken.security.Keys
import jakarta.servlet.http.Cookie
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import org.springframework.http.MediaType
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.ResultActionsDsl
import org.springframework.test.web.servlet.get
import org.springframework.test.web.servlet.post
import org.springframework.test.web.servlet.put
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.support.TransactionTemplate
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.util.Date
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** Renewing an expired session through the real security chain and PostgreSQL. */
// A real server as well, for the container's error dispatch, which MockMvc does not perform.
@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = ["nclex.account-deletion.cron=-"]
)
@AutoConfigureMockMvc
@Testcontainers
class SessionRenewalIntegrationTest {

    companion object {
        // Static: the rate-limit buckets outlive each test instance.
        private var clients = 0

        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")

        @JvmStatic
        @DynamicPropertySource
        fun registerProperties(registry: DynamicPropertyRegistry) {
            registry.add("spring.datasource.url", postgres::getJdbcUrl)
            registry.add("spring.datasource.username", postgres::getUsername)
            registry.add("spring.datasource.password", postgres::getPassword)
        }
    }

    @Autowired private lateinit var mvc: MockMvc
    @Autowired private lateinit var jdbc: JdbcTemplate
    @Autowired private lateinit var json: ObjectMapper
    @Autowired private lateinit var jwtUtil: JwtUtil
    @Autowired private lateinit var users: UserRepository
    @Autowired private lateinit var authService: AuthService
    @Autowired private lateinit var adminService: AdminService
    @Autowired private lateinit var transactionManager: PlatformTransactionManager
    @Value("\${nclex.jwt.secret}") private lateinit var secret: String
    @LocalServerPort private var port = 0

    private class Session(val email: String, val access: Cookie, val refresh: Cookie)

    private fun post(url: String, body: Map<String, Any>, vararg cookies: Cookie): ResultActionsDsl =
        mvc.post(url) {
            header("X-Real-IP", "10.1.${clients / 250}.${++clients % 250}")
            contentType = MediaType.APPLICATION_JSON
            content = json.writeValueAsString(body)
            if (cookies.isNotEmpty()) cookie(*cookies)
        }

    private fun register(): Session {
        val email = "${UUID.randomUUID()}@example.com"
        val response = post("/api/auth/register", mapOf("email" to email, "password" to "password123", "ageConfirmed" to true))
            .andExpect { status { isOk() } }.andReturn().response
        return Session(email, response.getCookie("nclex_token")!!, response.getCookie("nclex_refresh")!!)
    }

    private fun refresh(token: Cookie) = post("/api/auth/refresh", emptyMap(), token)

    private fun rotate(token: Cookie): Cookie =
        refresh(token).andExpect { status { isOk() } }.andReturn().response.getCookie("nclex_refresh")!!

    private fun refused(token: Cookie) {
        refresh(token).andExpect {
            status { isUnauthorized() }
            jsonPath("$.error") { value("UnauthorizedException") }
        }
    }

    private fun protectedRequest(access: Cookie?) =
        mvc.get("/api/flags") { if (access != null) cookie(access) }

    private fun user(email: String): User = users.findByEmail(email)!!

    private fun tokens(email: String): List<String> = jdbc.queryForList(
        "SELECT token FROM refresh_tokens WHERE user_id = ?", String::class.java, user(email).id
    )

    private fun backdate(token: Cookie) {
        val updated = jdbc.update(
            "UPDATE refresh_tokens SET replaced_at = replaced_at - interval '61 seconds' WHERE token = ?",
            token.value
        )
        assertThat(updated).isEqualTo(1)
    }

    private fun expiredAccess(user: User): Cookie {
        val token = Jwts.builder()
            .subject(user.id.toString())
            .claim("email", user.email)
            .claim("role", user.role.name)
            .claim("tokenVersion", user.tokenVersion)
            .expiration(Date(System.currentTimeMillis() - 1000))
            .signWith(Keys.hmacShaKeyFor(secret.toByteArray()))
            .compact()
        return Cookie("nclex_token", token)
    }

    @Test
    fun `an expired login gets 401 JSON, then works again after a refresh`() {
        val session = register()
        val expired = expiredAccess(user(session.email))

        listOf(null, Cookie("nclex_token", "garbage"), expired).forEach { access ->
            protectedRequest(access).andExpect {
                status { isUnauthorized() }
                content { contentTypeCompatibleWith(MediaType.APPLICATION_JSON) }
                jsonPath("$.error") { value("UnauthorizedException") }
                jsonPath("$.message") { value("Authentication required") }
                jsonPath("$.requestId") { isNotEmpty() }
            }
        }

        val renewed = refresh(session.refresh).andExpect { status { isOk() } }
            .andReturn().response.getCookie("nclex_token")!!
        protectedRequest(renewed).andExpect { status { isOk() } }
    }

    @Test
    fun `a signed-in student still gets 403 on admin endpoints`() {
        val session = register()

        mvc.get("/api/admin/kpis") { cookie(session.access) }.andExpect { status { isForbidden() } }
        mvc.get("/api/admin/kpis").andExpect { status { isUnauthorized() } }
    }

    @Test
    fun `a container error for a signed-in student is not reported as an expired login`() {
        val session = register()
        // The firewall rejects the semicolon and the container dispatches to /error.
        val request = HttpRequest.newBuilder(URI("http://localhost:$port/api/flags;x"))
            .header("Cookie", "nclex_token=${session.access.value}")
            .build()

        val response = HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString())

        assertThat(response.statusCode()).isEqualTo(400)
    }

    @Test
    fun `me says whether a signed-out client can renew`() {
        val session = register()

        mvc.get("/api/auth/me").andExpect {
            jsonPath("$.authenticated") { value(false) }
            jsonPath("$.renewable") { value(false) }
        }
        mvc.get("/api/auth/me") { cookie(session.refresh) }.andExpect {
            jsonPath("$.authenticated") { value(false) }
            jsonPath("$.renewable") { value(true) }
        }
    }

    @Test
    fun `concurrent refreshes of one token all succeed with one successor`() {
        val session = register()
        val threads = 8
        val pool = Executors.newFixedThreadPool(threads)
        val start = CountDownLatch(1)

        val successors = try {
            val results = (1..threads).map {
                pool.submit<String> {
                    start.await()
                    authService.validateAndRotateRefreshToken(session.refresh.value).refreshToken.token
                }
            }
            start.countDown()
            results.map { it.get(20, TimeUnit.SECONDS) }
        } finally {
            pool.shutdownNow()
        }

        assertThat(successors.toSet()).hasSize(1)
        assertThat(tokens(session.email)).containsExactlyInAnyOrder(session.refresh.value, successors.first())
    }

    @Test
    fun `a replaced token works for a minute, following the chain`() {
        val first = register()
        val second = rotate(first.refresh)
        assertThat(rotate(first.refresh).value).isEqualTo(second.value)

        val third = rotate(second)
        assertThat(rotate(first.refresh).value).isEqualTo(third.value)

        backdate(first.refresh)
        refused(first.refresh)
        // Refusing it revokes nothing else.
        assertThat(rotate(second).value).isEqualTo(third.value)
        val fourth = rotate(third)
        // The rotation also cleared out the token replaced over a minute ago.
        assertThat(tokens(first.email)).containsExactlyInAnyOrder(second.value, third.value, fourth.value)
    }

    @Test
    fun `old tokens are refused after a password change`() {
        val session = register()
        val successor = rotate(session.refresh)

        mvc.put("/api/account/password") {
            contentType = MediaType.APPLICATION_JSON
            content = json.writeValueAsString(
                mapOf("currentPassword" to "password123", "newPassword" to "newPassword1")
            )
            cookie(session.access)
        }.andExpect { status { isOk() } }

        refused(session.refresh)
        refused(successor)
    }

    @Test
    fun `old tokens are refused after a password reset`() {
        val session = register()
        val successor = rotate(session.refresh)
        val user = user(session.email)

        post(
            "/api/auth/reset-password",
            mapOf("token" to jwtUtil.createPasswordResetToken(user.id, user.tokenVersion), "newPassword" to "newPassword1")
        ).andExpect { status { isOk() } }

        refused(session.refresh)
        refused(successor)
    }

    @Test
    fun `old tokens are refused after a deletion request`() {
        val session = register()
        val successor = rotate(session.refresh)

        post("/api/account/delete", mapOf("confirmEmail" to session.email), session.access)
            .andExpect { status { isOk() } }

        refused(session.refresh)
        refused(successor)
    }

    @Test
    fun `old tokens are refused after an admin deactivates the user`() {
        val session = register()
        val successor = rotate(session.refresh)

        adminService.softDeleteUser(user(session.email).id)

        assertThat(tokens(session.email)).isEmpty()
        refused(session.refresh)
        refused(successor)
    }

    @Test
    fun `refusing an account awaiting deletion really deletes its tokens`() {
        val session = register()
        // Scheduled without revoking, so the refresh itself has to refuse and clean up.
        jdbc.update(
            "UPDATE users SET deletion_scheduled_at = now() + interval '30 days' WHERE email = ?", session.email
        )

        refresh(session.refresh).andExpect {
            status { isForbidden() }
            jsonPath("$.error") { value("AccountPendingDeletionException") }
        }
        assertThat(tokens(session.email)).isEmpty()
    }

    @Test
    fun `logout with a replaced token also ends its successors`() {
        val session = register()
        val second = rotate(session.refresh)
        val third = rotate(second)

        post("/api/auth/logout", emptyMap(), session.refresh).andExpect { status { isOk() } }

        assertThat(tokens(session.email)).isEmpty()
        refused(third)
    }

    @Test
    fun `signing in ends the session the browser held before`() {
        val first = register()
        val other = register()
        val successor = rotate(first.refresh)
        val credentials = mapOf("email" to other.email, "password" to "password123")

        post("/api/auth/login", credentials + ("password" to "wrong-password"), successor)
            .andExpect { status { isUnauthorized() } }
        assertThat(tokens(first.email)).contains(successor.value)

        post("/api/auth/login", credentials, successor).andExpect { status { isOk() } }

        refused(successor)
        // Its predecessor, though in the grace period, leads nowhere.
        refused(first.refresh)
        // Only the replaced session ends.
        rotate(other.refresh)

        val newAccount = mapOf(
            "email" to "${UUID.randomUUID()}@example.com", "password" to "password123", "ageConfirmed" to true
        )
        post("/api/auth/register", newAccount, other.refresh).andExpect { status { isOk() } }
        refused(other.refresh)
    }

    @Test
    fun `no session is started for a user who changed after the password check`() {
        val session = register()
        val checked = authService.login(session.email, "password123")
        jdbc.update("UPDATE users SET token_version = token_version + 1 WHERE id = ?", checked.id)

        assertThatThrownBy { authService.createRefreshToken(checked) }
            .isInstanceOf(UnauthorizedException::class.java)
        assertThat(tokens(session.email)).containsExactly(session.refresh.value)
    }

    @Test
    fun `a refresh waiting on a password change is refused`() {
        val session = register()
        val userId = user(session.email).id
        lateinit var waiting: CompletableFuture<RefreshedSession>

        TransactionTemplate(transactionManager).executeWithoutResult {
            // What a password change does while it holds the user lock.
            val user = users.findByIdForUpdate(userId)!!
            waiting = CompletableFuture.supplyAsync {
                authService.validateAndRotateRefreshToken(session.refresh.value)
            }
            Thread.sleep(500)
            assertThat(waiting).isNotDone()
            user.tokenVersion++
            authService.deleteAllRefreshTokens(userId)
            users.save(user)
        }

        assertThatThrownBy { waiting.get(10, TimeUnit.SECONDS) }
            .hasCauseInstanceOf(UnauthorizedException::class.java)
        assertThat(tokens(session.email)).isEmpty()
    }

    @Test
    fun `error reports from one address are limited and stored with capped text`() {
        fun report() = mvc.post("/api/errors/report") {
            header("X-Real-IP", "10.9.9.9")
            contentType = MediaType.APPLICATION_JSON
            content = json.writeValueAsString(mapOf("message" to "a".repeat(5000), "url" to "/page"))
        }

        repeat(30) { report().andExpect { status { isOk() } } }
        report().andExpect {
            status { isTooManyRequests() }
            jsonPath("$.status") { value("ignored") }
        }

        val lengths = jdbc.queryForList(
            "SELECT length(metadata->>'errorMessage') FROM audit_log WHERE ip_address = '10.9.9.9'", Int::class.java
        )
        assertThat(lengths).hasSize(30).containsOnly(2000)
        assertThat(jdbc.queryForObject(
            "SELECT count(*) FROM audit_log WHERE ip_address = '10.9.9.9' AND event_type = 'CLIENT_ERROR'", Int::class.java
        )).isEqualTo(30)
    }
}
