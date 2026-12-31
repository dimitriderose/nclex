package com.nclex.account

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import jakarta.servlet.http.Cookie
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.http.HttpMethod
import org.springframework.http.MediaType
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.mock.web.MockHttpServletResponse
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.net.URI
import java.time.Instant
import java.util.UUID

/** Remembering which privacy change notice a student closed, against the real security chain. */
@SpringBootTest(
    properties = [
        "nclex.account-deletion.cron=-", "nclex.snapshot.cron=-", "nclex.audit-log.cron=-",
        "nclex.answer-check.batch-size=0"
    ]
)
@AutoConfigureMockMvc
@Testcontainers
class PrivacyNoticeIntegrationTest {

    companion object {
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

    private class Person(val id: UUID, val email: String, val cookies: Array<Cookie>)

    private fun call(
        method: HttpMethod,
        url: String,
        who: Person?,
        body: Any? = null,
        viewAs: String? = null
    ): MockHttpServletResponse {
        val builder = request(method, URI(url))
            .header("X-Real-IP", "10.4.${clients / 250}.${++clients % 250}")
        if (who != null) builder.cookie(*who.cookies)
        if (viewAs != null) builder.header("X-View-As", viewAs)
        if (body != null) builder.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))
        return mvc.perform(builder).andReturn().response
    }

    private fun MockHttpServletResponse.body(): JsonNode {
        assertThat(status).describedAs(contentAsString).isEqualTo(200)
        return json.readTree(contentAsString)
    }

    private fun register(): Person {
        val email = "${UUID.randomUUID()}@example.com"
        val response = call(HttpMethod.POST, "/api/auth/register", null, mapOf("email" to email, "password" to "password123", "ageConfirmed" to true))
        assertThat(response.status).isEqualTo(200)
        val id = jdbc.queryForObject("SELECT id FROM users WHERE email = ?", UUID::class.java, email)!!
        return Person(id, email, response.cookies)
    }

    private fun close(who: Person?, date: Any?, viewAs: String? = null) =
        call(HttpMethod.PUT, "/api/account/privacy-notice", who, mapOf("date" to date), viewAs)

    private fun me(who: Person) = call(HttpMethod.GET, "/api/auth/me", who).body()

    private fun stored(who: Person): String? =
        jdbc.queryForObject("SELECT privacy_notice_date::text FROM users WHERE id = ?", String::class.java, who.id)

    private fun auditRows(who: Person) =
        jdbc.queryForObject("SELECT COUNT(*) FROM audit_log WHERE user_id = ?", Int::class.java, who.id)!!

    @Test
    fun `a new account has closed nothing, and me says when it was made`() {
        val before = Instant.now().minusSeconds(5)
        val student = register()

        val me = me(student)

        assertThat(me.has("privacyNoticeDate")).isTrue()
        assertThat(me["privacyNoticeDate"].isNull).isTrue()
        assertThat(Instant.parse(me["createdAt"].asText())).isBetween(before, Instant.now().plusSeconds(5))
        val export = call(HttpMethod.GET, "/api/account/export", student).body()
        assertThat(export["settings"]["privacyNoticeDate"].isNull).isTrue()
    }

    @Test
    fun `the date is stored, sent back, and in the data download, with no audit row`() {
        val student = register()
        val other = register()
        val rows = auditRows(student)

        assertThat(close(student, "2027-02-01").body()["privacyNoticeDate"].asText()).isEqualTo("2027-02-01")

        assertThat(auditRows(student)).isEqualTo(rows)
        assertThat(me(student)["privacyNoticeDate"].asText()).isEqualTo("2027-02-01")
        assertThat(stored(other)).isNull()
        val export = call(HttpMethod.GET, "/api/account/export", student).body()
        assertThat(export["settings"]["privacyNoticeDate"].asText()).isEqualTo("2027-02-01")
    }

    @Test
    fun `the date last closed is stored, even an earlier one, and sending it again changes nothing`() {
        val student = register()
        close(student, "2027-02-01").body()
        val updated = { jdbc.queryForObject("SELECT updated_at FROM users WHERE id = ?", java.sql.Timestamp::class.java, student.id) }
        val first = updated()

        assertThat(close(student, "2027-02-01").body()["privacyNoticeDate"].asText()).isEqualTo("2027-02-01")
        assertThat(updated()).isEqualTo(first)

        for (date in listOf("2026-06-01", "2028-01-15")) {
            assertThat(close(student, date).body()["privacyNoticeDate"].asText()).isEqualTo(date)
            assertThat(stored(student)).isEqualTo(date)
        }
    }

    @Test
    fun `anything but a date is refused`() {
        val student = register()

        for (date in listOf(null, "", "soon", "2027-2-1", "2027-02-30", "02/01/2027", "+999999999-12-31", "2027-02-01T00:00:00Z")) {
            val response = close(student, date)
            assertThat(response.status).describedAs("$date").isEqualTo(400)
        }
        assertThat(stored(student)).isNull()
    }

    @Test
    fun `it needs a login, and an admin viewing as the student can't write it`() {
        val admin = register()
        jdbc.update("UPDATE users SET role = 'ADMIN' WHERE id = ?", admin.id)
        val login = call(HttpMethod.POST, "/api/auth/login", null, mapOf("email" to admin.email, "password" to "password123"))
        val signedIn = Person(admin.id, admin.email, login.cookies)
        val student = register()
        val token = call(HttpMethod.POST, "/api/admin/users/${student.id}/view-as", signedIn).body()["token"].asText()

        assertThat(close(null, "2027-02-01").status).isEqualTo(401)
        val viewing = close(signedIn, "2027-02-01", token)

        assertThat(viewing.status).isEqualTo(403)
        assertThat(json.readTree(viewing.contentAsString)["error"].asText()).isEqualTo("ViewAsReadOnly")
        assertThat(stored(student)).isNull()
        assertThat(stored(signedIn)).isNull()
    }
}
