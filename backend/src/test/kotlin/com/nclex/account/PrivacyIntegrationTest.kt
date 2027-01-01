package com.nclex.account

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.scheduled.AccountPurger
import com.nclex.scheduled.AuditLogExpiryJob
import jakarta.servlet.http.Cookie
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.extension.ExtendWith
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.system.CapturedOutput
import org.springframework.boot.test.system.OutputCaptureExtension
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
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.sql.DataSource

/** Deletion, expiry and the data download, against the real security chain and PostgreSQL. */
@SpringBootTest(
    properties = [
        "nclex.account-deletion.cron=-", "nclex.snapshot.cron=-", "nclex.audit-log.cron=-",
        "nclex.answer-check.batch-size=0"
    ]
)
@AutoConfigureMockMvc
@Testcontainers
@ExtendWith(OutputCaptureExtension::class)
class PrivacyIntegrationTest {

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
    @Autowired private lateinit var expiry: AuditLogExpiryJob
    @Autowired private lateinit var purger: AccountPurger
    @Autowired private lateinit var dataSource: DataSource

    private class Person(val id: UUID, val email: String, val cookies: Array<Cookie>)

    private fun call(
        method: HttpMethod,
        url: String,
        who: Person?,
        body: Any? = null,
        viewAs: String? = null
    ): MockHttpServletResponse {
        val builder = request(method, URI(url))
            .header("X-Real-IP", "10.3.${clients / 250}.${++clients % 250}")
        if (who != null) builder.cookie(*who.cookies)
        if (viewAs != null) builder.header("X-View-As", viewAs)
        if (body != null) builder.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))
        return mvc.perform(builder).andReturn().response
    }

    private fun MockHttpServletResponse.body(): JsonNode {
        assertThat(status).describedAs(contentAsString).isBetween(200, 201)
        return json.readTree(contentAsString)
    }

    private fun register(): Person {
        val email = "${UUID.randomUUID()}@example.com"
        val response = call(HttpMethod.POST, "/api/auth/register", null, mapOf("email" to email, "password" to "password123", "ageConfirmed" to true))
        assertThat(response.status).isEqualTo(200)
        val id = jdbc.queryForObject("SELECT id FROM users WHERE email = ?", UUID::class.java, email)!!
        return Person(id, email, response.cookies)
    }

    private fun admin(): Person {
        val person = register()
        jdbc.update("UPDATE users SET role = 'ADMIN' WHERE id = ?", person.id)
        val login = call(HttpMethod.POST, "/api/auth/login", null, mapOf("email" to person.email, "password" to "password123"))
        return Person(person.id, person.email, login.cookies)
    }

    private fun audit(type: String, user: UUID?, daysAgo: Int = 0): UUID {
        val id = UUID.randomUUID()
        jdbc.update(
            """INSERT INTO audit_log (id, event_type, user_id, ip_address, created_at)
               VALUES (?, ?, ?, '192.0.2.1', NOW() - make_interval(days => ?))""",
            id, type, user, daysAgo
        )
        return id
    }

    private fun count(sql: String, vararg args: Any): Int =
        jdbc.queryForObject("SELECT COUNT(*) FROM $sql", Int::class.java, *args)!!

    // ── Age confirmation ─────────────────────────────────────────────

    @Test
    fun `an account is refused without the age confirmation, and nothing is stored`() {
        val email = "${UUID.randomUUID()}@example.com"
        val missing = mapOf("email" to email, "password" to "password123")
        val rows = count("audit_log")

        for (body in listOf(missing, missing + ("ageConfirmed" to false), missing + ("ageConfirmed" to null))) {
            val response = call(HttpMethod.POST, "/api/auth/register", null, body)

            assertThat(response.status).isEqualTo(400)
            assertThat(json.readTree(response.contentAsString)["message"].asText())
                .isEqualTo("Confirm that you are 18 or older to create an account. If you don't see a box for this, refresh the page.")
            assertThat(response.cookies).isEmpty()
        }

        assertThat(count("users WHERE email = ?", email)).isZero()
        assertThat(count("audit_log")).isEqualTo(rows)
    }

    @Test
    fun `an account is made with the age confirmation, which is not recorded`() {
        val student = register()

        assertThat(count("users WHERE id = ?", student.id)).isEqualTo(1)
        val metadata = jdbc.queryForList(
            "SELECT metadata::text FROM audit_log WHERE user_id = ?", String::class.java, student.id
        )
        assertThat(metadata).allSatisfy { assertThat(it.orEmpty()).doesNotContain("age") }
    }

    // ── Audit log ────────────────────────────────────────────────────

    @Test
    fun `registering and signing in put no address in the audit log`() {
        val student = register()
        call(HttpMethod.POST, "/api/auth/login", null, mapOf("email" to student.email, "password" to "password123"))

        val rows = jdbc.queryForList(
            "SELECT event_type, metadata::text AS metadata FROM audit_log WHERE user_id = ?", student.id
        )

        assertThat(rows.map { it["event_type"] }).contains("USER_REGISTERED", "USER_LOGIN")
        assertThat(rows).allSatisfy { assertThat(it["metadata"].toString()).doesNotContain("@") }
    }

    @Test
    fun `an admin's hard delete removes the student's audit rows and records itself`() {
        val admin = admin()
        val student = register()
        val other = register()
        val row = audit("USER_LOGIN", student.id)

        val response = call(HttpMethod.DELETE, "/api/admin/users/${student.id}?confirm=true", admin)

        assertThat(response.status).isEqualTo(200)
        assertThat(count("users WHERE id = ?", student.id)).isZero()
        assertThat(count("audit_log WHERE id = ?", row)).isZero()
        assertThat(count("audit_log WHERE event_type = 'USER_REGISTERED' AND user_id = ?", other.id)).isEqualTo(1)
        assertThat(
            count("audit_log WHERE event_type = 'ADMIN_HARD_DELETE' AND metadata->>'targetUserId' = ?", student.id.toString())
        ).isEqualTo(1)
    }

    @Test
    fun `rows older than 90 days are deleted, and only a deletion is logged`() {
        jdbc.update("DELETE FROM audit_log")
        val recent = audit("USER_LOGIN", null, 89)
        audit("USER_LOGIN", null, 91)
        audit("ERROR", null, 400)

        expiry.deleteExpiredRows()
        expiry.deleteExpiredRows()

        assertThat(count("audit_log WHERE id = ?", recent)).isEqualTo(1)
        assertThat(count("audit_log WHERE created_at < NOW() - INTERVAL '90 days'")).isZero()
        val events = jdbc.queryForList(
            "SELECT metadata::text FROM audit_log WHERE event_type = 'AUDIT_LOG_EXPIRED'", String::class.java
        )
        assertThat(events).hasSize(1)
        assertThat(json.readTree(events.single())["deletedCount"].asInt()).isEqualTo(2)
    }

    @Test
    fun `deleting an administrator's account, by either path, takes their address off others' rows`() {
        val remaining = admin()
        val student = register()
        val deleted = admin()
        val purged = admin()
        fun viewed(actor: Person, user: UUID?): UUID {
            val id = audit("USER_LOGIN", user)
            jdbc.update("UPDATE audit_log SET actor_id = ? WHERE id = ?", actor.id, id)
            return id
        }
        val rows = listOf(viewed(deleted, student.id), viewed(deleted, null), viewed(purged, student.id))
        val own = audit("USER_LOGIN", student.id)

        assertThat(call(HttpMethod.DELETE, "/api/admin/users/${deleted.id}?confirm=true", remaining).status).isEqualTo(200)
        jdbc.update("UPDATE users SET deletion_scheduled_at = NOW() - INTERVAL '1 day' WHERE id = ?", purged.id)
        assertThat(purger.purge(purged.id, Instant.now())).isTrue()

        for (row in rows) {
            assertThat(
                count("audit_log WHERE id = ? AND ip_address IS NULL AND metadata->>'byAdministrator' = 'true'", row)
            ).isEqualTo(1)
        }
        assertThat(count("audit_log WHERE id = ? AND ip_address IS NOT NULL", own)).isEqualTo(1)

        val logins = call(HttpMethod.GET, "/api/account/export", student).body()["activityLog"]
            .filter { it["event"].asText() == "USER_LOGIN" }
        assertThat(logins.filter { it["byAdministrator"].asBoolean() })
            .hasSize(2)
            .allSatisfy {
                assertThat(it["ipAddress"]?.isNull ?: true).isTrue()
                assertThat(it["details"]?.isNull ?: true).isTrue()
            }
        assertThat(logins.filterNot { it["byAdministrator"].asBoolean() }).hasSize(1)
    }

    @Test
    fun `losing a race for an address is a conflict that quotes it nowhere`(output: CapturedOutput) {
        val email = "${UUID.randomUUID()}@example.com"
        val executor = Executors.newSingleThreadExecutor()
        try {
            dataSource.connection.use { rival ->
                rival.autoCommit = false
                // Uncommitted, so the existence check misses it and the insert waits on the unique index.
                rival.prepareStatement("INSERT INTO users (email, password_hash) VALUES (?, 'x')").use {
                    it.setString(1, email)
                    it.executeUpdate()
                }
                val response = executor.submit<MockHttpServletResponse> {
                    call(HttpMethod.POST, "/api/auth/register", null, mapOf("email" to email, "password" to "password123", "ageConfirmed" to true))
                }
                val deadline = System.currentTimeMillis() + 10_000
                while (count("pg_stat_activity WHERE wait_event_type = 'Lock'") == 0) {
                    check(System.currentTimeMillis() < deadline) { "The registration never waited on the lock" }
                    Thread.sleep(20)
                }
                rival.commit()

                assertThat(response.get(10, TimeUnit.SECONDS).status).isEqualTo(409)
            }
        } finally {
            executor.shutdownNow()
        }

        // Hibernate logs the failed statement; the constraint's name shows it was captured.
        assertThat(output.all).contains("users_email_key").doesNotContain(email)
        assertThat(count("audit_log WHERE metadata::text LIKE ?", "%$email%")).isZero()
    }

    // ── Deleted bookmarks and highlights ─────────────────────────────

    private fun highlight(action: String, text: String? = null, note: String? = null) = mapOf(
        "items" to listOf(
            mapOf(
                "action" to action, "clientId" to "h1", "contentKey" to "book", "color" to "yellow",
                "text" to text, "note" to note, "startXpath" to "/p[1]", "startOffset" to 0,
                "endXpath" to "/p[1]", "endOffset" to 4
            )
        )
    )

    private fun bookmark(action: String, clientId: String, label: String?) = mapOf(
        "items" to listOf(
            mapOf("action" to action, "clientId" to clientId, "contentKey" to "book", "page" to 3, "label" to label)
        )
    )

    @Test
    fun `a deletion blanks the content, and a later upsert brings the right content back`() {
        val student = register()
        val since = "2020-01-01T00:00:00Z"
        fun sync(kind: String, body: Any) = call(HttpMethod.POST, "/api/annotations/$kind/sync", student, body).body()[kind][0]
        sync("highlights", highlight("upsert", "private words", "my note"))
        sync("bookmarks", bookmark("upsert", "b1", "first label"))

        // What the deleting client sends along is not kept either.
        val deletedHighlight = sync("highlights", highlight("delete", "private words", "my note"))
        val deletedBookmark = sync("bookmarks", bookmark("delete", "b1", "first label"))

        val changes = call(HttpMethod.GET, "/api/annotations/changes?since=$since", student).body()
        for (row in listOf(deletedHighlight, changes["highlights"][0])) {
            assertThat(row["deletedAt"].isNull).isFalse()
            assertThat(row["text"].asText()).isEmpty()
            assertThat(row["note"].isNull).isTrue()
        }
        for (row in listOf(deletedBookmark, changes["bookmarks"][0])) {
            assertThat(row["deletedAt"].isNull).isFalse()
            assertThat(row["label"].isNull).isTrue()
        }
        assertThat(count("highlights WHERE user_id = ? AND (text <> '' OR note IS NOT NULL)", student.id)).isZero()
        assertThat(count("bookmarks WHERE user_id = ? AND label IS NOT NULL", student.id)).isZero()

        val revived = sync("highlights", highlight("upsert", "new words", "new note"))
        // Another device's clientId takes over the page's row.
        val retaken = sync("bookmarks", bookmark("upsert", "b2", "second label"))

        assertThat(revived["deletedAt"].isNull).isTrue()
        assertThat(revived["text"].asText()).isEqualTo("new words")
        assertThat(revived["note"].asText()).isEqualTo("new note")
        assertThat(retaken["deletedAt"].isNull).isTrue()
        assertThat(retaken["label"].asText()).isEqualTo("second label")
    }

    // ── Data download ────────────────────────────────────────────────

    /** One of everything, each holding [mark] where it holds text. */
    private fun fill(student: Person, mark: String, admin: Person) {
        val id = student.id
        val question = UUID.randomUUID()
        jdbc.update("UPDATE users SET display_name = ? WHERE id = ?", "$mark name", id)
        jdbc.update(
            """UPDATE user_stats SET streak = 4, readiness_score = 61.5, exam_date = '2027-03-01',
                   history = jsonb_build_array(jsonb_build_object('note', ?::text)) WHERE user_id = ?""",
            "$mark history", id
        )
        jdbc.update(
            """INSERT INTO generated_questions (id, topic, question_type, difficulty, stem, options, correct_answer,
                   rationale, content_hash) VALUES (?, 'topic', 'mc', 'easy', ?, '[]', '{}', 'r', ?)""",
            question, "$mark stem", question.toString()
        )
        jdbc.update(
            "INSERT INTO question_attempts (id, user_id, question_id, correct, credit) VALUES (?, ?, ?, true, 1)",
            UUID.randomUUID(), id, question
        )
        jdbc.update(
            """INSERT INTO readiness_snapshots (user_id, snapshot_date, readiness_score, readiness_band)
               VALUES (?, '2026-01-02', 55, 'Low')""",
            id
        )
        jdbc.update(
            """INSERT INTO exam_sessions (user_id, status, total_questions, question_history)
               VALUES (?, 'COMPLETED', 1,
                   jsonb_build_array(jsonb_build_object('questionId', ?::text, 'selectedAnswer', ?::text)))""",
            id, question.toString(), "$mark answer"
        )
        jdbc.update(
            """INSERT INTO ngn_results (user_id, case_id, question_id, topic, score, max_score, answered_at)
               VALUES (?, 'case', 'q1', ?, 1, 2, NOW())""",
            id, "$mark case"
        )
        jdbc.update(
            """INSERT INTO flagged_questions (user_id, topic, question, category, interval_days, rationale_hash)
               VALUES (?, 'topic', jsonb_build_object('front', ?::text), 'FLASHCARD', 6, ?)""",
            id, "$mark front", "$mark-hash"
        )
        jdbc.update(
            """INSERT INTO reading_positions (user_id, content_key, position)
               VALUES (?, ?, '{"page":2}')""",
            id, "$mark book"
        )
        for ((page, deleted) in listOf(1 to null, 2 to "2026-01-01")) {
            val kind = if (deleted == null) "kept" else "removed"
            jdbc.update(
                """INSERT INTO bookmarks (user_id, content_key, page, label, client_id, deleted_at)
                   VALUES (?, 'book', ?, ?, ?, ?::timestamptz)""",
                id, page, "$mark $kind label", "$mark-$kind-b", deleted
            )
            jdbc.update(
                """INSERT INTO highlights (user_id, content_key, client_id, color, text, start_xpath, start_offset,
                       end_xpath, end_offset, deleted_at)
                   VALUES (?, 'book', ?, 'yellow', ?, '/p[1]', 0, '/p[1]', 4, ?::timestamptz)""",
                id, "$mark-$kind-h", "$mark $kind highlight", deleted
            )
        }
        jdbc.update(
            """INSERT INTO question_reports (user_id, question_topic, report_reason, user_notes, review_notes,
                   question_data) VALUES (?, 'topic', 'reason', ?, ?, '{}')""",
            id, "$mark report", "$mark review by admin"
        )
        jdbc.update(
            """INSERT INTO webauthn_credentials (user_id, credential_id, public_key, sign_count, device_name)
               VALUES (?, ?, ?, 987654, ?)""",
            id, "$mark-credential-id", "$mark-public-key", "$mark laptop"
        )
        // An admin looking as the student, from the admin's own address.
        jdbc.update(
            """INSERT INTO audit_log (event_type, user_id, actor_id, ip_address, metadata)
               VALUES ('NOT_FOUND_ERROR', ?, ?, '198.51.100.77', '{"message":"admin only detail"}')""",
            id, admin.id
        )
        jdbc.update(
            """INSERT INTO audit_log (event_type, user_id, ip_address, metadata)
               VALUES ('ERROR', ?, '192.0.2.9', '{"message":"Key (credential_id)=(secret)","requestPath":"/api/x"}')""",
            id
        )
        jdbc.update(
            """INSERT INTO audit_log (event_type, user_id, metadata)
               VALUES ('CLIENT_ERROR', ?, '{"url":"https://example.com/reset-password"}')""",
            id
        )
    }

    @Test
    fun `the download holds the student's data and nothing secret or anyone else's`() {
        val admin = admin()
        val student = register()
        val other = register()
        fill(student, "mine", admin)
        fill(other, "theirs", admin)

        val response = call(HttpMethod.GET, "/api/account/export", student)

        assertThat(response.status).isEqualTo(200)
        assertThat(response.getHeader("Content-Disposition")).isEqualTo("attachment; filename=\"nclex-trainer-data.json\"")
        assertThat(response.getHeader("Cache-Control")).isEqualTo("no-store")
        val text = response.contentAsString
        val data = json.readTree(text)

        assertThat(data["account"]["email"].asText()).isEqualTo(student.email)
        assertThat(data["account"]["displayName"].asText()).isEqualTo("mine name")
        assertThat(data["settings"]["examDate"].asText()).isEqualTo("2027-03-01")
        assertThat(data["stats"]["readinessScore"].asDouble()).isEqualTo(61.5)
        assertThat(data["readinessSnapshots"][0]["readinessBand"].asText()).isEqualTo("Low")
        assertThat(data["questionAttempts"][0]["questionStem"].asText()).isEqualTo("mine stem")
        assertThat(data["exams"][0]["answers"][0]["selectedAnswers"].asText()).isEqualTo("mine answer")
        assertThat(data["flagsAndFlashcards"][0]["intervalDays"].asInt()).isEqualTo(6)
        assertThat(data["passkeys"][0].fieldNames().asSequence().toList())
            .containsExactly("name", "createdAt", "lastUsedAt")
        assertThat(data["bookmarks"]).hasSize(1)
        assertThat(data["highlights"]).hasSize(1)
        for (expected in listOf(
            "mine history", "mine case", "mine front", "mine book", "mine kept label", "mine kept highlight",
            "mine report", "mine laptop", "192.0.2.9", "https://example.com/reset-password"
        )) {
            assertThat(text).contains(expected)
        }

        val activity = data["activityLog"].associateBy { it["event"].asText() }
        assertThat(activity.getValue("USER_REGISTERED")["ipAddress"].asText()).startsWith("10.3.")
        assertThat(activity.getValue("NOT_FOUND_ERROR")["byAdministrator"].asBoolean()).isTrue()
        assertThat(activity.getValue("NOT_FOUND_ERROR")["ipAddress"].isNull).isTrue()
        assertThat(activity.getValue("NOT_FOUND_ERROR")["details"].isNull).isTrue()
        assertThat(activity.getValue("ERROR")["details"]["requestPath"].asText()).isEqualTo("/api/x")

        val passwordHash = jdbc.queryForObject("SELECT password_hash FROM users WHERE id = ?", String::class.java, student.id)!!
        val tokens = jdbc.queryForList("SELECT token FROM refresh_tokens", String::class.java)
        assertThat(text).doesNotContain(
            "theirs", other.email, other.id.toString(),
            passwordHash, *tokens.toTypedArray(), *student.cookies.map { it.value }.toTypedArray(),
            "mine-credential-id", "mine-public-key", "987654", "mine-hash", "(secret)",
            "mine removed", "review by admin", "admin only detail", "198.51.100.77",
            admin.id.toString(), admin.email,
            "passwordHash", "tokenVersion", "signCount", "credentialId", "publicKey", "reviewNotes", "actorId"
        )
        assertThat(count("audit_log WHERE event_type = 'AUTH_DATA_EXPORTED' AND user_id = ?", student.id)).isEqualTo(1)
    }

    @Test
    fun `only the student can download their data, and only so often`() {
        val admin = admin()
        val student = register()
        val token = json.readTree(
            call(HttpMethod.POST, "/api/admin/users/${student.id}/view-as", admin).contentAsString
        )["token"].asText()

        val viewed = call(HttpMethod.GET, "/api/account/export", admin, viewAs = token)

        assertThat(viewed.status).isEqualTo(403)
        assertThat(json.readTree(viewed.contentAsString)["error"].asText()).isEqualTo("ViewAsReadOnly")
        assertThat(call(HttpMethod.GET, "/api/account/export", null).status).isEqualTo(401)
        repeat(5) { assertThat(call(HttpMethod.GET, "/api/account/export", student).status).isEqualTo(200) }
        assertThat(call(HttpMethod.GET, "/api/account/export", student).status).isEqualTo(429)
        // The limit is each student's own.
        assertThat(call(HttpMethod.GET, "/api/account/export", register()).status).isEqualTo(200)
    }
}
