package com.nclex.auth

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.model.RefreshToken
import com.nclex.repository.RefreshTokenRepository
import jakarta.servlet.http.Cookie
import org.assertj.core.api.Assertions.assertThat
import org.flywaydb.core.Flyway
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.extension.ExtendWith
import org.springframework.boot.SpringApplication
import org.springframework.boot.context.event.ApplicationReadyEvent
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.system.CapturedOutput
import org.springframework.boot.test.system.OutputCaptureExtension
import org.springframework.context.ConfigurableApplicationContext
import org.springframework.http.HttpMethod
import org.springframework.http.MediaType
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.net.URI
import java.time.Duration
import java.time.Instant
import java.util.UUID

private const val PASSWORD = "password123"
private const val BASE_URL = "https://study.example.com"

/** Private sign-up link and admin approval, through the real security chain and PostgreSQL. */
@SpringBootTest(
    properties = [
        "nclex.signup.approval-required=true", "nclex.app.base-url=$BASE_URL/",
        "nclex.account-deletion.cron=-", "nclex.snapshot.cron=-", "nclex.answer-check.batch-size=0"
    ]
)
@AutoConfigureMockMvc
@Testcontainers
@ExtendWith(OutputCaptureExtension::class)
class SignUpApprovalIntegrationTest {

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
    @Autowired private lateinit var refreshTokens: RefreshTokenRepository
    @Autowired private lateinit var context: ConfigurableApplicationContext

    private class Reply(val status: Int, val body: JsonNode, val cookies: Array<Cookie>)

    private class Person(val id: UUID, val email: String, val cookies: Array<Cookie>)

    /** Each test starts as a fresh install. */
    @BeforeEach
    fun freshInstall() {
        jdbc.execute("TRUNCATE users, audit_log CASCADE")
        jdbc.update("UPDATE signup_code SET code = NULL")
    }

    private fun call(
        method: HttpMethod,
        url: String,
        cookies: Array<Cookie> = emptyArray(),
        body: Any? = null,
        viewAs: String? = null
    ): Reply {
        val n = synchronized(Companion) { ++clients }
        val builder = request(method, URI(url)).header("X-Real-IP", "10.3.${n / 250}.${n % 250}")
        if (cookies.isNotEmpty()) builder.cookie(*cookies)
        if (viewAs != null) builder.header("X-View-As", viewAs)
        if (body != null) builder.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))
        val response = mvc.perform(builder).andReturn().response
        val text = response.contentAsString
        return Reply(
            response.status,
            if (text.startsWith("{") || text.startsWith("[")) json.readTree(text) else json.createObjectNode(),
            response.cookies
        )
    }

    private fun register(email: String, code: String? = null) = call(
        HttpMethod.POST, "/api/auth/register",
        body = mapOf("email" to email, "password" to PASSWORD, "ageConfirmed" to true, "signUpCode" to code)
    )

    private fun login(email: String, password: String = PASSWORD) =
        call(HttpMethod.POST, "/api/auth/login", body = mapOf("email" to email, "password" to password))

    private fun linkRequired() = call(HttpMethod.GET, "/api/auth/signup").body["linkRequired"].asBoolean()

    private fun newEmail() = "${UUID.randomUUID()}@example.com"

    private fun userId(email: String): UUID =
        jdbc.queryForObject("SELECT id FROM users WHERE email = ?", UUID::class.java, email)!!

    private fun userCount(): Int = jdbc.queryForObject("SELECT count(*) FROM users", Int::class.java)!!

    private fun storedCode(): String? =
        jdbc.queryForObject("SELECT code FROM signup_code", String::class.java)

    /** As the server's `link` and `admin` commands do it, with the database alone. */
    private fun admin(): Person {
        if (storedCode() == null) startUp()
        val email = newEmail()
        assertThat(register(email, storedCode()).status).isEqualTo(202)
        jdbc.update("UPDATE users SET role = 'ADMIN', approved_at = now() WHERE email = ?", email)
        return Person(userId(email), email, login(email).cookies)
    }

    private fun startUp() = context.publishEvent(
        ApplicationReadyEvent(SpringApplication(), emptyArray(), context, Duration.ZERO)
    )

    private fun code(admin: Person, method: HttpMethod = HttpMethod.GET): String {
        val link = call(method, "/api/admin/signup/link", admin.cookies).body["link"].asText()
        assertThat(link).startsWith("$BASE_URL/login#signup=")
        return link.substringAfter('=')
    }

    private fun waiting(admin: Person): List<String> =
        call(HttpMethod.GET, "/api/admin/signup", admin.cookies).body["waiting"].map { it["email"].asText() }

    private fun approve(admin: Person, id: UUID) = call(HttpMethod.POST, "/api/admin/users/$id/approve", admin.cookies)

    private fun assertRefused(reply: Reply, error: String) {
        assertThat(reply.status).isEqualTo(403)
        assertThat(reply.body["error"].asText()).isEqualTo(error)
        assertThat(reply.cookies).isEmpty()
    }

    @Test
    fun `the first account needs the link and approval like any other`() {
        assertThat(linkRequired()).isTrue()
        startUp()
        val code = storedCode()!!
        assertThat(code).matches("[A-Za-z0-9_-]{43}")
        // A restart keeps it.
        startUp()
        assertThat(storedCode()).isEqualTo(code)

        assertRefused(register(newEmail()), "SignUpLinkException")
        assertThat(userCount()).isZero()

        val email = newEmail()
        assertThat(register(email, code).status).isEqualTo(202)
        assertRefused(login(email), "AccountAwaitingApprovalException")
    }

    @Test
    fun `a cleared code is replaced where it is next read, even by a refused sign-up`() {
        startUp()
        val old = storedCode()!!
        jdbc.update("UPDATE signup_code SET code = NULL")

        assertRefused(register(newEmail(), old), "SignUpLinkException")

        assertThat(storedCode()).isNotNull().isNotEqualTo(old)
        assertThat(userCount()).isZero()
    }

    @Test
    fun `from link to sign-in through an admin's approval`(output: CapturedOutput) {
        val admin = admin()
        val code = code(admin)
        // 32 random bytes, url-safe, and the same until it is replaced.
        assertThat(code).matches("[A-Za-z0-9_-]{43}")
        assertThat(code(admin)).isEqualTo(code)

        // Without the code, a taken address reads like any other.
        for (attempt in listOf(register(newEmail()), register(admin.email), register(admin.email, "x".repeat(43)))) {
            assertRefused(attempt, "SignUpLinkException")
            assertThat(attempt.body["message"].asText())
                .isEqualTo("This sign-up link no longer works. Ask whoever runs the app for a new one.")
        }
        assertThat(userCount()).isEqualTo(1)
        assertThat(register(admin.email, code).status).isEqualTo(409)

        val email = newEmail()
        val made = register(email, code)
        assertThat(made.status).isEqualTo(202)
        assertThat(made.body["waitingForApproval"].asBoolean()).isTrue()
        assertThat(made.cookies).isEmpty()
        val id = userId(email)
        assertThat(jdbc.queryForObject("SELECT approved_at FROM users WHERE id = ?", java.sql.Timestamp::class.java, id)).isNull()
        assertThat(jdbc.queryForObject("SELECT count(*) FROM refresh_tokens WHERE user_id = ?", Int::class.java, id)).isZero()

        // Only the right password learns that the account is waiting.
        assertRefused(login(email), "AccountAwaitingApprovalException")
        assertThat(login(email, "wrong-password").status).isEqualTo(401)
        assertThat(waiting(admin)).containsExactly(email)

        // No token gets it in.
        val access = arrayOf(Cookie(JwtUtil.COOKIE_NAME, jwtUtil.createToken(id, email, "USER", 0)))
        assertThat(call(HttpMethod.GET, "/api/stats", access).status).isEqualTo(401)
        assertThat(call(HttpMethod.GET, "/api/auth/me", access).body["authenticated"].asBoolean()).isFalse()
        refreshTokens.save(RefreshToken(userId = id, token = "planted", expiresAt = Instant.now().plusSeconds(60)))
        val refreshed = call(HttpMethod.POST, "/api/auth/refresh", arrayOf(Cookie(JwtUtil.REFRESH_COOKIE_NAME, "planted")))
        assertRefused(refreshed, "AccountAwaitingApprovalException")
        assertThat(jdbc.queryForObject("SELECT count(*) FROM refresh_tokens WHERE user_id = ?", Int::class.java, id)).isZero()

        // Nor does a password reset.
        val reset = call(
            HttpMethod.POST, "/api/auth/reset-password",
            body = mapOf("token" to jwtUtil.createPasswordResetToken(id, 0), "newPassword" to "another-password1")
        )
        assertThat(reset.status).isEqualTo(200)
        assertRefused(login(email, "another-password1"), "AccountAwaitingApprovalException")

        // An admin may look at the empty account, read-only as for anyone.
        val view = call(HttpMethod.POST, "/api/admin/users/$id/view-as", admin.cookies)
        assertThat(view.status).isEqualTo(200)
        assertThat(call(HttpMethod.GET, "/api/stats", admin.cookies, viewAs = view.body["token"].asText()).status)
            .isEqualTo(200)

        val approved = approve(admin, id)
        assertThat(approved.status).isEqualTo(200)
        assertThat(approved.body["waitingForApproval"].asBoolean()).isFalse()
        assertThat(approve(admin, id).status).isEqualTo(409)
        assertThat(waiting(admin)).isEmpty()
        val signedIn = login(email, "another-password1")
        assertThat(signedIn.status).isEqualTo(200)
        assertThat(call(HttpMethod.GET, "/api/account/export", signedIn.cookies).body["account"]["approvedAt"].isNull)
            .isFalse()

        // A new link stops the old one and leaves accounts alone.
        val next = code(admin, HttpMethod.POST)
        assertThat(next).isNotEqualTo(code)
        assertRefused(register(newEmail(), code), "SignUpLinkException")
        assertThat(register(newEmail(), next).status).isEqualTo(202)
        assertThat(login(email, "another-password1").status).isEqualTo(200)

        val audit = jdbc.queryForList("SELECT event_type, user_id, actor_id, metadata::text AS metadata FROM audit_log")
        assertThat(audit.filter { it["event_type"] == "ADMIN_APPROVE_USER" })
            .singleElement().matches { it["user_id"] == id && it["actor_id"] == admin.id }
        assertThat(audit.filter { it["event_type"] == "ADMIN_SIGNUP_LINK_CHANGE" })
            .singleElement().matches { it["actor_id"] == admin.id }
        assertThat(audit.toString()).doesNotContain(code, next)
        assertThat(output.all).doesNotContain(code, next)
    }

    @Test
    fun `declining deletes an account only while it still waits`() {
        val admin = admin()
        val code = code(admin)
        val email = newEmail()
        register(email, code)
        val id = userId(email)
        val other = newEmail()
        register(other, code)
        fun decline(id: UUID) = call(HttpMethod.POST, "/api/admin/users/$id/decline", admin.cookies)

        // Approved after the list that still shows it was loaded.
        approve(admin, userId(other))
        assertThat(decline(userId(other)).status).isEqualTo(409)
        assertThat(login(other).status).isEqualTo(200)

        assertThat(decline(id).status).isEqualTo(200)
        assertThat(waiting(admin)).isEmpty()
        assertThat(login(email).status).isEqualTo(401)
        assertThat(decline(id).status).isEqualTo(404)
        val audit = jdbc.queryForList(
            "SELECT actor_id, metadata::text AS metadata FROM audit_log WHERE event_type = 'ADMIN_DECLINE_USER'"
        )
        assertThat(audit).singleElement()
            .matches { it["actor_id"] == admin.id && id.toString() in it["metadata"] as String }
    }

    @Test
    fun `only an admin may see the link, replace it or approve`() {
        val admin = admin()
        val code = code(admin)
        val email = newEmail()
        register(email, code)
        val student = newEmail()
        register(student, code)
        approve(admin, userId(student))
        val cookies = login(student).cookies
        val endpoints = listOf(
            HttpMethod.GET to "/api/admin/signup",
            HttpMethod.GET to "/api/admin/signup/link",
            HttpMethod.POST to "/api/admin/signup/link",
            HttpMethod.POST to "/api/admin/users/${userId(email)}/approve",
            HttpMethod.POST to "/api/admin/users/${userId(email)}/decline"
        )

        for ((method, url) in endpoints) {
            assertThat(call(method, url, cookies).status).`as`(url).isEqualTo(403)
            assertThat(call(method, url).status).`as`(url).isEqualTo(401)
        }
        assertThat(code(admin)).isEqualTo(code)
        assertThat(waiting(admin)).containsExactly(email)
    }

    @Test
    fun `the migration approves every account there already is`() {
        fun flyway(target: String) = Flyway.configure()
            .dataSource(postgres.jdbcUrl, postgres.username, postgres.password)
            .schemas("upgrade")
            .target(target)
            .load()
        jdbc.execute("DROP SCHEMA IF EXISTS upgrade CASCADE")
        flyway("39").migrate()
        jdbc.update("INSERT INTO upgrade.users (email, password_hash) VALUES ('old@example.com', 'hash')")

        flyway("40").migrate()

        assertThat(
            jdbc.queryForObject("SELECT count(*) FROM upgrade.users WHERE approved_at = created_at", Int::class.java)
        ).isEqualTo(1)
        jdbc.execute("DROP SCHEMA upgrade CASCADE")
    }
}
