package com.nclex.admin

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import io.jsonwebtoken.Jwts
import io.jsonwebtoken.security.Keys
import jakarta.servlet.http.Cookie
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
import org.springframework.boot.test.context.SpringBootTest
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
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.Date
import java.util.UUID

/** An admin's work on a student's account, through the real security chain and PostgreSQL. */
@SpringBootTest(properties = ["nclex.account-deletion.cron=-", "nclex.snapshot.cron=-", "nclex.answer-check.batch-size=0"])
@AutoConfigureMockMvc
@Testcontainers
class AdminAccountIntegrationTest {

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
    @Value("\${nclex.jwt.secret}") private lateinit var secret: String

    private data class Reply(val status: Int, val body: JsonNode, val cookies: Array<Cookie>, val cacheControl: String?)

    private class Person(val id: UUID, val email: String, val cookies: Array<Cookie>)

    private fun call(
        method: HttpMethod,
        url: String,
        cookies: Array<Cookie>?,
        body: Any? = null,
        viewAs: String? = null
    ): Reply {
        val builder = request(method, URI(url))
            .header("X-Real-IP", "10.2.${clients / 250}.${++clients % 250}")
        if (!cookies.isNullOrEmpty()) builder.cookie(*cookies)
        if (viewAs != null) builder.header("X-View-As", viewAs)
        if (body != null) builder.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))
        val response = mvc.perform(builder).andReturn().response
        val text = response.contentAsString
        return Reply(
            response.status,
            if (text.startsWith("{") || text.startsWith("[")) json.readTree(text) else json.createObjectNode(),
            response.cookies,
            response.getHeader("Cache-Control")
        )
    }

    private fun get(url: String, who: Person?, viewAs: String? = null) = call(HttpMethod.GET, url, who?.cookies, viewAs = viewAs)

    private fun login(email: String, password: String) =
        call(HttpMethod.POST, "/api/auth/login", null, mapOf("email" to email, "password" to password))

    private fun register(): Person {
        val email = "${UUID.randomUUID()}@example.com"
        val reply = call(HttpMethod.POST, "/api/auth/register", null, mapOf("email" to email, "password" to "password123", "ageConfirmed" to true))
        assertThat(reply.status).isEqualTo(200)
        val id = jdbc.queryForObject("SELECT id FROM users WHERE email = ?", UUID::class.java, email)!!
        return Person(id, email, reply.cookies)
    }

    private fun admin(): Person {
        val person = register()
        jdbc.update("UPDATE users SET role = 'ADMIN' WHERE id = ?", person.id)
        return Person(person.id, person.email, login(person.email, "password123").cookies)
    }

    private fun viewAs(admin: Person, student: Person) =
        call(HttpMethod.POST, "/api/admin/users/${student.id}/view-as", admin.cookies)

    private fun audit(eventType: String, userId: UUID): List<Map<String, Any?>> = jdbc.queryForList(
        "SELECT actor_id, metadata::text AS metadata FROM audit_log WHERE event_type = ? AND user_id = ?",
        eventType, userId
    )

    private fun rows(userId: UUID): String = listOf(
        "users WHERE id", "user_stats WHERE user_id", "flagged_questions WHERE user_id",
        "exam_sessions WHERE user_id", "refresh_tokens WHERE user_id"
    ).joinToString { jdbc.queryForList("SELECT * FROM $it = ?", userId).toString() }

    private fun assertRefused(reply: Reply, error: String) {
        assertThat(reply.status).isEqualTo(403)
        assertThat(reply.body["error"].asText()).isEqualTo(error)
        assertThat(reply.body["message"].asText()).isNotBlank()
        assertThat(reply.body["requestId"].asText()).isNotBlank()
    }

    @Test
    fun `a temporary password forces a new one before anything else`() {
        val admin = admin()
        val student = register()

        val issued = call(HttpMethod.POST, "/api/admin/users/${student.id}/temporary-password", admin.cookies)
        assertThat(issued.status).isEqualTo(200)
        assertThat(issued.cacheControl).contains("no-store")
        val temporary = issued.body["temporaryPassword"].asText()
        assertThat(temporary).hasSizeGreaterThanOrEqualTo(12).doesNotContainPattern("[0O1lI]")
        assertThat(audit("ADMIN_PASSWORD_RESET", student.id).single()["actor_id"]).isEqualTo(admin.id)
        assertThat(audit("ADMIN_PASSWORD_RESET", student.id).single().toString()).doesNotContain(temporary)

        // Signed out everywhere, and the old password is gone.
        assertThat(get("/api/flags", student).status).isEqualTo(401)
        assertThat(call(HttpMethod.POST, "/api/auth/refresh", student.cookies).status).isEqualTo(401)
        assertThat(login(student.email, "password123").status).isEqualTo(401)

        val signedIn = login(student.email, temporary)
        assertThat(signedIn.status).isEqualTo(200)
        val forced = Person(student.id, student.email, signedIn.cookies)
        assertThat(get("/api/auth/me", forced).body["mustChangePassword"].asBoolean()).isTrue()
        assertRefused(get("/api/flags", forced), "PasswordChangeRequired")
        assertRefused(get("/api/%66lags", forced), "PasswordChangeRequired")
        assertRefused(
            call(HttpMethod.PUT, "/api/account/profile", forced.cookies, mapOf("displayName" to "Sam")),
            "PasswordChangeRequired"
        )
        assertThat(get("/api/health", forced).status).isEqualTo(200)
        // Refreshing is allowed, and the new session is held to the same rule.
        val renewed = call(HttpMethod.POST, "/api/auth/refresh", forced.cookies)
        assertThat(renewed.status).isEqualTo(200)
        assertRefused(call(HttpMethod.GET, "/api/flags", renewed.cookies), "PasswordChangeRequired")

        val changed = call(
            HttpMethod.PUT, "/api/account/password", renewed.cookies,
            mapOf("currentPassword" to temporary, "newPassword" to "ownPassword1")
        )
        assertThat(changed.status).isEqualTo(200)
        assertThat(call(HttpMethod.GET, "/api/flags", changed.cookies).status).isEqualTo(200)
        assertThat(call(HttpMethod.GET, "/api/auth/me", changed.cookies).body["mustChangePassword"].asBoolean()).isFalse()
    }

    @Test
    fun `view as reads the student's data and writes nothing`() {
        val admin = admin()
        val student = register()
        call(
            HttpMethod.POST, "/api/flags", student.cookies,
            mapOf("topic" to "Management of Care", "question" to mapOf("stem" to "Which first?"), "category" to "REVIEW")
        )

        val view = viewAs(admin, student)
        assertThat(view.status).isEqualTo(200)
        assertThat(view.cacheControl).contains("no-store")
        assertThat(view.body["user"]["userId"].asText()).isEqualTo(student.id.toString())
        assertThat(view.body["user"]["role"].asText()).isEqualTo("USER")
        assertThat(view.body["user"]["authenticated"].asBoolean()).isTrue()
        assertThat(view.body["expiresAt"].asText()).isNotBlank()
        assertThat(audit("ADMIN_IMPERSONATE", student.id).single()["metadata"].toString()).contains("expiresAt")
        val token = view.body["token"].asText()
        val before = rows(student.id)

        val flags = get("/api/flags", admin, token)
        assertThat(flags.status).isEqualTo(200)
        assertThat(flags.body["content"].single()["question"]["stem"].asText()).isEqualTo("Which first?")
        listOf(
            "/api/progress", "/api/study-plan", "/api/stats", "/api/readiness", "/api/readiness/history",
            "/api/reading-positions", "/api/exam/current", "/api/exam/history",
            "/api/annotations/changes?since=2026-01-01T00:00:00Z"
        ).forEach { assertThat(get(it, admin, token).status).describedAs(it).isEqualTo(200) }

        assertRefused(call(HttpMethod.POST, "/api/flags", admin.cookies, emptyMap<String, Any>(), token), "ViewAsReadOnly")
        assertRefused(call(HttpMethod.PATCH, "/api/stats/history", admin.cookies, emptyMap<String, Any>(), token), "ViewAsReadOnly")
        assertRefused(call(HttpMethod.DELETE, "/api/flags/${UUID.randomUUID()}", admin.cookies, viewAs = token), "ViewAsReadOnly")
        listOf(
            "/api/admin/users", "/api/%61dmin/users", "/api/admin/users/${student.id}", "/api/auth/me",
            "/api/account/passkeys",
            // Reading an exam's state can choose and record a question.
            "/api/exam/${UUID.randomUUID()}"
        ).forEach { assertRefused(get(it, admin, token), "ViewAsReadOnly") }

        // An error seen while viewing is not the student's own doing.
        assertThat(get("/api/content/no-such-key", admin, token).status).isEqualTo(404)
        assertThat(audit("NOT_FOUND_ERROR", student.id).single()["actor_id"]).isEqualTo(admin.id)

        assertThat(rows(student.id)).isEqualTo(before)

        // Not a login, a reset link or a cancel link.
        assertThat(call(HttpMethod.GET, "/api/flags", arrayOf(Cookie("nclex_token", token))).status).isEqualTo(401)
        assertThat(
            call(HttpMethod.POST, "/api/auth/reset-password", null, mapOf("token" to token, "newPassword" to "newPassword1")).status
        ).isEqualTo(400)
        assertThat(call(HttpMethod.POST, "/api/account/cancel-deletion", null, mapOf("token" to token)).status).isEqualTo(400)
    }

    @Test
    fun `a bad view-as header never runs as the admin`() {
        val admin = admin()
        val otherAdmin = admin()
        val student = register()
        val token = viewAs(admin, student).body["token"].asText()
        val expired = Jwts.builder()
            .subject(student.id.toString())
            .claim("purpose", "view-as")
            .claim("adminId", admin.id.toString())
            .expiration(Date(System.currentTimeMillis() - 1000))
            .signWith(Keys.hmacShaKeyFor(secret.toByteArray()))
            .compact()
        val accessToken = admin.cookies.first { it.name == "nclex_token" }.value

        listOf(expired, "garbage", "", accessToken).forEach { bad ->
            assertRefused(get("/api/flags", admin, bad), "ViewAsExpired")
            assertRefused(get("/api/admin/users", admin, bad), "ViewAsExpired")
        }
        // Another admin's token, and a student's login, are no use.
        assertRefused(get("/api/flags", otherAdmin, token), "ViewAsExpired")
        assertRefused(get("/api/flags", student, token), "ViewAsExpired")
        // With no login there is nothing to view with: 401, so that the client renews.
        assertThat(get("/api/flags", null, token).status).isEqualTo(401)
        // The admin's current role counts, not the one in their login.
        jdbc.update("UPDATE users SET role = 'USER' WHERE id = ?", admin.id)
        assertRefused(get("/api/flags", admin, token), "ViewAsExpired")
    }

    @Test
    fun `view as is limited to three times a day, and only for students`() {
        val admin = admin()
        val student = register()

        repeat(3) { assertThat(viewAs(admin, student).status).isEqualTo(200) }
        assertThat(viewAs(admin, student).status).isEqualTo(429)
        assertThat(audit("ADMIN_IMPERSONATE", student.id)).hasSize(3)
        // The limit is for each admin and student.
        assertThat(viewAs(admin(), student).status).isEqualTo(200)
        assertThat(viewAs(admin, register()).status).isEqualTo(200)
        // Yesterday's don't count.
        jdbc.update("UPDATE audit_log SET created_at = created_at - interval '1 day' WHERE user_id = ?", student.id)
        assertThat(viewAs(admin, student).status).isEqualTo(200)

        assertThat(viewAs(admin, admin).status).isEqualTo(400)
        assertThat(viewAs(admin, admin()).status).isEqualTo(400)
        assertThat(call(HttpMethod.POST, "/api/admin/users/${student.id}/view-as", student.cookies).status).isEqualTo(403)
    }

    @Test
    fun `an admin edits a student's email and exam date`() {
        val admin = admin()
        val student = register()
        val other = register()
        val url = "/api/admin/users/${student.id}"
        val today = LocalDate.now(ZoneOffset.UTC)
        fun patch(body: Any) = call(HttpMethod.PATCH, url, admin.cookies, body)
        fun edit(email: String, examDate: String?) = patch(mapOf("email" to email, "examDate" to examDate))
        // No stats row yet: saving a date makes one.
        jdbc.update("DELETE FROM user_stats WHERE user_id = ?", student.id)

        val newEmail = "new-${student.email}"
        val edited = edit("  ${newEmail.uppercase()} ", today.plusDays(30).toString())
        assertThat(edited.status).isEqualTo(200)
        assertThat(edited.body["email"].asText()).isEqualTo(newEmail)
        assertThat(edited.body["examDate"].asText()).isEqualTo(today.plusDays(30).toString())
        assertThat(edited.body["mustChangePassword"].asBoolean()).isFalse()
        val row = audit("ADMIN_USER_EDIT", student.id).single()
        assertThat(row["metadata"].toString()).contains("email", "examDate").doesNotContain("@")

        // The login ends but the session renews, with the new address.
        assertThat(get("/api/flags", student).status).isEqualTo(401)
        val renewed = call(HttpMethod.POST, "/api/auth/refresh", student.cookies)
        assertThat(renewed.status).isEqualTo(200)
        assertThat(call(HttpMethod.GET, "/api/auth/me", renewed.cookies).body["email"].asText()).isEqualTo(newEmail)

        // Nothing changed: no audit row and no new version.
        assertThat(edit(newEmail, today.plusDays(30).toString()).status).isEqualTo(200)
        assertThat(audit("ADMIN_USER_EDIT", student.id)).hasSize(1)
        assertThat(call(HttpMethod.GET, "/api/flags", renewed.cookies).status).isEqualTo(200)

        assertThat(edit(other.email, null).status).isEqualTo(409)
        assertThat(edit("not-an-address", null).status).isEqualTo(400)
        assertThat(edit(newEmail, today.minusDays(2).toString()).status).isEqualTo(400)
        assertThat(edit(newEmail, "soon").status).isEqualTo(400)
        // A refused date leaves the address alone too.
        assertThat(edit("other-$newEmail", today.minusDays(2).toString()).status).isEqualTo(400)
        assertThat(get(url, admin).body["email"].asText()).isEqualTo(newEmail)

        assertThat(edit(newEmail, today.minusDays(1).toString()).status).isEqualTo(200)
        // A date that has since passed may be sent back unchanged.
        jdbc.update("UPDATE user_stats SET exam_date = ? WHERE user_id = ?", today.minusDays(9), student.id)
        assertThat(edit(newEmail, today.minusDays(9).toString()).status).isEqualTo(200)
        assertThat(edit(newEmail, null).body["examDate"].isNull).isTrue()

        // Only what is sent changes.
        val date = today.plusDays(10).toString()
        assertThat(patch(mapOf("examDate" to date)).body["email"].asText()).isEqualTo(newEmail)
        val moved = "moved-$newEmail"
        val emailOnly = patch(mapOf("email" to moved))
        assertThat(emailOnly.body["email"].asText()).isEqualTo(moved)
        assertThat(emailOnly.body["examDate"].asText()).isEqualTo(date)
        assertThat(patch(emptyMap<String, Any>()).body["examDate"].asText()).isEqualTo(date)
        assertThat(patch(mapOf("examDate" to null)).body["examDate"].isNull).isTrue()

        listOf(
            mapOf("email" to null), mapOf("email" to 7), mapOf("email" to ""), mapOf("email" to listOf("a@b.com")),
            mapOf("examDate" to 20260101), mapOf("examDate" to ""), mapOf("examDate" to "+10000-01-01"),
            mapOf("email" to "a-$moved", "examDate" to false), listOf("email"), "email"
        ).forEach { assertThat(patch(it).status).describedAs("$it").isEqualTo(400) }
        assertThat(get(url, admin).body["email"].asText()).isEqualTo(moved)

        assertThat(call(HttpMethod.PATCH, "/api/admin/users/${UUID.randomUUID()}", admin.cookies, mapOf("email" to "a@b.com")).status)
            .isEqualTo(404)
    }

    @Test
    fun `a student's stats and the role rules`() {
        val admin = admin()
        val student = register()
        jdbc.update("UPDATE user_stats SET readiness_score = 80, daily_study_minutes = 60 WHERE user_id = ?", student.id)
        call(
            HttpMethod.POST, "/api/flags", student.cookies,
            mapOf("topic" to "Management of Care", "question" to mapOf("front" to "Card"), "category" to "REVIEW")
        )
        jdbc.update(
            "INSERT INTO exam_sessions (id, user_id, status, total_questions, correct_count) VALUES (?, ?, 'ABANDONED', 4, 3)",
            UUID.randomUUID(), student.id
        )

        val stats = get("/api/admin/users/${student.id}/stats?timeZone=America/New_York", admin)
        assertThat(stats.status).isEqualTo(200)
        assertThat(stats.body["user"]["readinessBand"].asText()).isEqualTo("High")
        assertThat(stats.body["dailyStudyMinutes"].asInt()).isEqualTo(60)
        assertThat(stats.body["progress"]["questionsAnswered"].asInt()).isZero()
        val exam = stats.body["exams"].single()
        assertThat(exam["answered"].asInt()).isEqualTo(4)
        assertThat(exam["correct"].asInt()).isEqualTo(3)
        assertThat(exam["completedAt"].isNull).isTrue()
        assertThat(stats.body["flags"]["counts"]["REVIEW"].asInt()).isEqualTo(1)
        assertThat(stats.body["flags"]["recent"].single()["stem"].isNull).isTrue()

        fun role(who: Person, role: String) =
            call(HttpMethod.PATCH, "/api/admin/users/${who.id}/role", admin.cookies, mapOf("role" to role))
        assertThat(role(admin, "USER").status).isEqualTo(400)
        assertThat(role(student, "OWNER").status).isEqualTo(400)
        assertThat(call(HttpMethod.POST, "/api/admin/users/${admin.id}/temporary-password", admin.cookies).status)
            .isEqualTo(400)
    }
}
