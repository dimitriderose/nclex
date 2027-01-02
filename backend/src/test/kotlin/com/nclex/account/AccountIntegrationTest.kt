package com.nclex.account

import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.auth.JwtUtil
import com.nclex.email.EmailSender
import com.nclex.model.User
import com.nclex.repository.UserRepository
import com.nclex.scheduled.AccountDeletionJob
import com.nclex.scheduled.AccountPurger
import jakarta.servlet.http.Cookie
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.context.TestConfiguration
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Import
import org.springframework.context.annotation.Primary
import org.springframework.http.MediaType
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.test.web.servlet.MockHttpServletRequestDsl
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
import java.sql.Timestamp
import java.time.Instant
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** The account flows through the real application context, security chain and PostgreSQL. */
@SpringBootTest(properties = ["nclex.account-deletion.cron=-"])
@AutoConfigureMockMvc
@Import(AccountIntegrationTest.Mail::class)
@Testcontainers
class AccountIntegrationTest {

    class Outbox : EmailSender {
        val sent = LinkedBlockingQueue<Pair<String, String>>()
        override val available = true
        override fun send(to: String, subject: String, text: String) {
            sent.add(to to text)
        }

        fun nextToken(path: String): String {
            val (_, text) = checkNotNull(sent.poll(10, TimeUnit.SECONDS)) { "No email sent" }
            return checkNotNull(Regex("http://localhost:3000/$path#token=(\\S+)").find(text)).groupValues[1]
        }
    }

    @TestConfiguration
    class Mail {
        @Bean
        @Primary
        fun outbox() = Outbox()
    }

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
    @Autowired private lateinit var outbox: Outbox
    @Autowired private lateinit var jwtUtil: JwtUtil
    @Autowired private lateinit var users: UserRepository
    @Autowired private lateinit var job: AccountDeletionJob
    @Autowired private lateinit var purger: AccountPurger
    @Autowired private lateinit var transactionManager: PlatformTransactionManager

    @Autowired private lateinit var scheduler: ThreadPoolTaskScheduler

    @Test
    fun `scheduled jobs do not share a single thread`() {
        assertThat(scheduler.scheduledThreadPoolExecutor.corePoolSize).isEqualTo(3)
    }

    @BeforeEach
    fun clearOutbox() = outbox.sent.clear()

    // Each request comes from its own address, so per-IP limits don't couple the tests.
    private fun MockHttpServletRequestDsl.send(body: Map<String, Any>) {
        header("X-Real-IP", "10.0.${clients / 250}.${++clients % 250}")
        contentType = MediaType.APPLICATION_JSON
        content = json.writeValueAsString(body)
    }

    private fun post(url: String, body: Map<String, Any>, vararg cookies: Cookie): ResultActionsDsl =
        mvc.post(url) {
            send(body)
            if (cookies.isNotEmpty()) cookie(*cookies)
        }

    private fun register(): Pair<String, Array<Cookie>> {
        val email = "${UUID.randomUUID()}@example.com"
        val result = post("/api/auth/register", mapOf("email" to email, "password" to "password123", "ageConfirmed" to true))
            .andExpect { status { isOk() } }.andReturn()
        return email to result.response.cookies
    }

    private fun login(email: String, password: String) =
        post("/api/auth/login", mapOf("email" to email, "password" to password))

    private fun me(token: String) =
        mvc.get("/api/auth/me") { header("Authorization", "Bearer $token") }

    private fun column(email: String, name: String): Any? =
        jdbc.queryForMap("SELECT * FROM users WHERE email = ?", email)[name]

    @Test
    fun `a reset link is not a login and works exactly once`() {
        val (email, cookies) = register()
        post("/api/auth/forgot-password", mapOf("email" to email))
            .andExpect { status { isOk() }; jsonPath("$.emailAvailable") { value(true) } }
        val token = outbox.nextToken("reset-password")

        me(token).andExpect { jsonPath("$.authenticated") { value(false) } }

        post("/api/auth/reset-password", mapOf("token" to token, "newPassword" to "newPassword1"))
            .andExpect { status { isOk() } }
        post("/api/auth/reset-password", mapOf("token" to token, "newPassword" to "otherPassword1"))
            .andExpect { status { isBadRequest() }; jsonPath("$.error") { value("ValidationException") } }

        me(cookies.first { it.name == "nclex_token" }.value).andExpect { jsonPath("$.authenticated") { value(false) } }
        post("/api/auth/refresh", emptyMap(), *cookies).andExpect { status { isUnauthorized() } }
        login(email, "password123").andExpect { status { isUnauthorized() } }
        login(email, "newPassword1").andExpect { status { isOk() } }
    }

    @Test
    fun `a new X-Forwarded-For on each login does not escape the per-IP limit`() {
        fun attempt(realIp: String, forwarded: String) = mvc.post("/api/auth/login") {
            header("X-Real-IP", realIp)
            header("X-Forwarded-For", forwarded)
            contentType = MediaType.APPLICATION_JSON
            content = json.writeValueAsString(mapOf("email" to "nobody@example.com", "password" to "password123"))
        }

        repeat(5) { attempt("203.0.113.7", "198.51.100.$it").andExpect { status { isUnauthorized() } } }
        attempt("203.0.113.7", "198.51.100.99").andExpect { status { isTooManyRequests() } }
        attempt("203.0.113.8", "198.51.100.99").andExpect { status { isUnauthorized() } }
    }

    @Test
    fun `forgot password is limited per email whether or not it exists`() {
        val email = "nobody-${UUID.randomUUID()}@example.com"
        repeat(3) { post("/api/auth/forgot-password", mapOf("email" to email)).andExpect { status { isOk() } } }
        post("/api/auth/forgot-password", mapOf("email" to email.uppercase()))
            .andExpect { status { isTooManyRequests() } }
        assertThat(outbox.sent).isEmpty()
    }

    @Test
    fun `changing the password keeps only this device signed in`() {
        val (email, cookies) = register()
        val result = mvc.put("/api/account/password") {
            send(mapOf("currentPassword" to "password123", "newPassword" to "newPassword1"))
            cookie(*cookies)
        }.andExpect { status { isOk() } }.andReturn()

        post("/api/auth/refresh", emptyMap(), *cookies).andExpect { status { isUnauthorized() } }
        post("/api/auth/refresh", emptyMap(), *result.response.cookies).andExpect { status { isOk() } }
        login(email, "newPassword1").andExpect { status { isOk() } }
    }

    @Test
    fun `deletion blocks login until cancelled by link or credentials`() {
        val (email, cookies) = register()
        post("/api/account/delete", mapOf("confirmEmail" to email), *cookies)
            .andExpect { status { isOk() }; jsonPath("$.deletionScheduledAt") { isString() } }
        val token = outbox.nextToken("cancel-deletion")

        me(token).andExpect { jsonPath("$.authenticated") { value(false) } }
        // Signed out: the old cookie no longer opens a protected endpoint.
        post("/api/account/delete", mapOf("confirmEmail" to email), *cookies).andExpect { status { isUnauthorized() } }
        login(email, "password123").andExpect {
            status { isForbidden() }
            jsonPath("$.error") { value("AccountPendingDeletionException") }
        }
        login(email, "wrongPassword").andExpect { status { isUnauthorized() } }

        post("/api/account/cancel-deletion", mapOf("token" to token)).andExpect { status { isOk() } }
        post("/api/account/cancel-deletion", mapOf("token" to token)).andExpect { status { isConflict() } }
        assertThat(column(email, "deletion_requested_at")).isNull()

        val again = login(email, "password123").andExpect { status { isOk() } }.andReturn().response.cookies
        post("/api/account/delete", mapOf("confirmEmail" to email), *again).andExpect { status { isOk() } }
        post("/api/account/cancel-deletion", mapOf("token" to token)).andExpect { status { isBadRequest() } }
        post("/api/account/cancel-deletion", mapOf("email" to email, "password" to "wrongPassword"))
            .andExpect { status { isBadRequest() } }
        post("/api/account/cancel-deletion", mapOf("email" to email, "password" to "password123"))
            .andExpect { status { isOk() } }
        assertThat(column(email, "deletion_scheduled_at")).isNull()
    }

    // ── the deletion job ─────────────────────────────────────────────

    private fun userReferences(): List<Map<String, Any>> = jdbc.queryForList(
        """
        SELECT tc.table_name, kcu.column_name, rc.delete_rule
        FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage kcu
          ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
        JOIN information_schema.referential_constraints rc
          ON rc.constraint_name = tc.constraint_name AND rc.constraint_schema = tc.table_schema
        JOIN information_schema.constraint_column_usage ccu
          ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
        WHERE tc.constraint_type = 'FOREIGN KEY' AND ccu.table_name = 'users'
        """
    )

    private fun rows(table: String, column: String, userId: UUID): Int =
        jdbc.queryForObject("SELECT count(*) FROM $table WHERE $column = ?", Int::class.java, userId)

    private fun seedEverything(userId: UUID): UUID {
        val questionId = UUID.randomUUID()
        jdbc.update(
            """INSERT INTO generated_questions (id, topic, question_type, difficulty, stem, options, correct_answer,
               rationale, content_hash) VALUES (?, 't', 'mc', 'easy', 's', '[]', '{}', 'r', ?)""",
            questionId, questionId.toString()
        )
        jdbc.update("INSERT INTO user_stats (user_id) VALUES (?) ON CONFLICT (user_id) DO NOTHING", userId)
        jdbc.update("INSERT INTO flagged_questions (user_id, topic, question, category) VALUES (?, 't', '{}', 'HARD')", userId)
        jdbc.update("INSERT INTO reading_positions (user_id, content_key) VALUES (?, 'k')", userId)
        jdbc.update(
            "INSERT INTO webauthn_credentials (user_id, credential_id, public_key) VALUES (?, ?, 'p')",
            userId, UUID.randomUUID().toString()
        )
        jdbc.update("INSERT INTO recovery_codes (id, user_id, code_hash) VALUES (gen_random_uuid(), ?, 'h')", userId)
        jdbc.update("INSERT INTO readiness_snapshots (user_id, snapshot_date) VALUES (?, current_date)", userId)
        jdbc.update("INSERT INTO exam_sessions (user_id) VALUES (?)", userId)
        jdbc.update(
            """INSERT INTO ngn_results (user_id, case_id, question_id, topic, score, max_score, answered_at)
               VALUES (?, 'c', 'q', 'Sepsis', 1, 1, now())""",
            userId
        )
        jdbc.update("INSERT INTO bookmarks (user_id, content_key, page, client_id) VALUES (?, 'k', 1, 'c')", userId)
        jdbc.update(
            """INSERT INTO highlights (user_id, content_key, client_id, color, text, start_xpath, start_offset,
               end_xpath, end_offset) VALUES (?, 'k', ?, 'blue', 't', 'a', 0, 'b', 1)""",
            userId, UUID.randomUUID().toString()
        )
        jdbc.update(
            "INSERT INTO refresh_tokens (id, user_id, token, expires_at) VALUES (?, ?, ?, now())",
            UUID.randomUUID(), userId, UUID.randomUUID().toString()
        )
        jdbc.update(
            "INSERT INTO question_attempts (id, user_id, question_id, correct, credit) VALUES (?, ?, ?, true, 1)",
            UUID.randomUUID(), userId, questionId
        )
        jdbc.update("INSERT INTO audit_log (event_type, user_id, actor_id) VALUES ('SEED', ?, ?)", userId, userId)
        val reportId = UUID.randomUUID()
        jdbc.update(
            "INSERT INTO question_reports (id, user_id, question_topic, report_reason) VALUES (?, ?, 't', 'r')",
            reportId, userId
        )
        return reportId
    }

    private fun newUser(scheduledAt: Instant? = null, requestedAt: Instant? = scheduledAt): UUID =
        users.save(
            User(
                email = "${UUID.randomUUID()}@example.com", passwordHash = "hash",
                deletionRequestedAt = requestedAt, deletionScheduledAt = scheduledAt
            )
        ).id

    @Test
    fun `every foreign key to users cascades or nulls`() {
        val references = userReferences()
        assertThat(references).hasSizeGreaterThanOrEqualTo(13)
        assertThat(references).allSatisfy { assertThat(it["delete_rule"]).isIn("CASCADE", "SET NULL") }
    }

    @Test
    fun `the job removes everything about a due user and nothing else`() {
        val past = Instant.now().minusSeconds(60)
        val due = newUser(past)
        val bystander = newUser()
        val deactivated = newUser(requestedAt = past.minusSeconds(90L * 86_400))
        val notYetDue = newUser(Instant.now().plusSeconds(86_400))
        val cancelled = newUser(past)
        jdbc.update("UPDATE users SET deletion_scheduled_at = NULL, deletion_requested_at = NULL WHERE id = ?", cancelled)

        val reportId = seedEverything(due)
        seedEverything(bystander)
        // A row about someone else that the due user caused (actor only) is kept, without the actor.
        jdbc.update("INSERT INTO audit_log (event_type, user_id, actor_id) VALUES ('ACTED', ?, ?)", bystander, due)

        val references = userReferences().map { it["table_name"] as String to it["column_name"] as String }
        references.forEach { (table, column) ->
            assertThat(rows(table, column, due)).describedAs("$table.$column seeded").isPositive()
        }
        val before = references.associateWith { rows(it.first, it.second, bystander) }

        job.processScheduledDeletions()

        references.forEach { (table, column) ->
            assertThat(rows(table, column, due)).describedAs("$table.$column").isZero()
        }
        assertThat(references.associateWith { rows(it.first, it.second, bystander) }).isEqualTo(before)
        assertThat(users.existsById(due)).isFalse()
        listOf(bystander, deactivated, notYetDue, cancelled).forEach { assertThat(users.existsById(it)).isTrue() }
        val report = jdbc.queryForMap("SELECT user_id FROM question_reports WHERE id = ?", reportId)
        assertThat(report["user_id"]).isNull()
        assertThat(
            jdbc.queryForObject(
                "SELECT count(*) FROM audit_log WHERE event_type = 'DELETION_JOB_SUCCESS' AND user_id IS NULL",
                Int::class.java
            )
        ).isPositive()
    }

    @Test
    fun `a cancellation holding the row lock beats the purge`() {
        val userId = newUser(Instant.now().minusSeconds(1))
        lateinit var purge: CompletableFuture<Boolean>

        TransactionTemplate(transactionManager).executeWithoutResult {
            val user = users.findByIdForUpdate(userId)!!
            purge = CompletableFuture.supplyAsync { purger.purge(userId, Instant.now()) }
            Thread.sleep(500)
            assertThat(purge).isNotDone()
            user.deletionScheduledAt = null
            users.save(user)
        }

        assertThat(purge.get(10, TimeUnit.SECONDS)).isFalse()
        assertThat(users.existsById(userId)).isTrue()
    }

    @Test
    fun `a passed deadline cannot be cancelled by credentials`() {
        val (email, _) = register()
        jdbc.update(
            "UPDATE users SET deletion_scheduled_at = ? WHERE email = ?",
            Timestamp.from(Instant.now().minusSeconds(1)), email
        )
        post("/api/account/cancel-deletion", mapOf("email" to email, "password" to "password123"))
            .andExpect { status { isGone() } }
    }

    // ── profile, question mode and email ─────────────────────────────

    private fun put(url: String, body: Map<String, Any>, cookies: Array<Cookie>): ResultActionsDsl =
        mvc.put(url) {
            send(body)
            cookie(*cookies)
        }

    private fun changeEmail(cookies: Array<Cookie>, newEmail: String, password: String = "password123") =
        put("/api/account/email", mapOf("currentPassword" to password, "newEmail" to newEmail), cookies)

    private fun newAddress() = "${UUID.randomUUID()}@example.com"

    @Test
    fun `the display name and question mode are saved and reported by me`() {
        val (email, cookies) = register()
        val token = cookies.first { it.name == "nclex_token" }.value
        me(token).andExpect {
            jsonPath("$.displayName") { value(null) }
            jsonPath("$.questionMode") { value("MC") }
        }

        put("/api/account/profile", mapOf("displayName" to "  Sam "), cookies)
            .andExpect { status { isOk() }; jsonPath("$.displayName") { value("Sam") } }
        put("/api/account/question-mode", mapOf("questionMode" to "NGN"), cookies)
            .andExpect { status { isOk() }; jsonPath("$.questionMode") { value("NGN") } }
        listOf(mapOf("questionMode" to "OTHER"), emptyMap()).forEach {
            put("/api/account/question-mode", it, cookies).andExpect { status { isBadRequest() } }
        }
        put("/api/account/profile", mapOf("displayName" to "a".repeat(51)), cookies)
            .andExpect { status { isBadRequest() } }

        // Neither change signs anything out.
        me(token).andExpect {
            jsonPath("$.email") { value(email) }
            jsonPath("$.displayName") { value("Sam") }
            jsonPath("$.questionMode") { value("NGN") }
        }
        put("/api/account/profile", mapOf("displayName" to " "), cookies)
            .andExpect { jsonPath("$.displayName") { value(null) } }
        assertThat(column(email, "display_name")).isNull()
    }

    @Test
    fun `changing the email keeps only this device signed in, under the new address`() {
        val (email, cookies) = register()
        post("/api/auth/forgot-password", mapOf("email" to email)).andExpect { status { isOk() } }
        val resetToken = outbox.nextToken("reset-password")
        val newEmail = newAddress()

        val result = changeEmail(cookies, newEmail.uppercase()).andExpect {
            status { isOk() }
            jsonPath("$.email") { value(newEmail) }
            jsonPath("$.emailAvailable") { value(true) }
        }.andReturn()

        val (to, text) = checkNotNull(outbox.sent.poll(10, TimeUnit.SECONDS))
        assertThat(to).isEqualTo(email)
        assertThat(text).doesNotContain(newEmail)
        me(cookies.first { it.name == "nclex_token" }.value).andExpect { jsonPath("$.authenticated") { value(false) } }
        post("/api/auth/refresh", emptyMap(), *cookies).andExpect { status { isUnauthorized() } }
        post("/api/auth/refresh", emptyMap(), *result.response.cookies).andExpect { status { isOk() } }
        post("/api/auth/reset-password", mapOf("token" to resetToken, "newPassword" to "newPassword1"))
            .andExpect { status { isBadRequest() } }
        login(email, "password123").andExpect { status { isUnauthorized() } }
        login(newEmail, "password123").andExpect { status { isOk() } }
        val metadata = jdbc.queryForObject(
            "SELECT coalesce(metadata::text, '') FROM audit_log WHERE event_type = 'AUTH_EMAIL_CHANGED' AND user_id = ?",
            String::class.java, userId(newEmail)
        )
        assertThat(metadata).doesNotContain("@")
    }

    @Test
    fun `a taken address is refused, but only after the right password`() {
        val (taken, _) = register()
        val (email, cookies) = register()

        changeEmail(cookies, taken, "wrongPassword").andExpect {
            status { isBadRequest() }
            jsonPath("$.message") { value("Current password is incorrect") }
        }
        changeEmail(cookies, taken.uppercase()).andExpect {
            status { isConflict() }
            jsonPath("$.message") { value("An account with this email already exists") }
        }
        assertThat(column(email, "token_version")).isEqualTo(0)
    }

    @Test
    fun `an address claimed while the change is in flight is a conflict`() {
        val (email, cookies) = register()
        val wanted = newAddress()
        lateinit var change: CompletableFuture<Int>

        TransactionTemplate(transactionManager).executeWithoutResult {
            // Uncommitted, so the change sees no such address and then waits on the unique index.
            users.saveAndFlush(User(email = wanted, passwordHash = "hash"))
            change = CompletableFuture.supplyAsync { changeEmail(cookies, wanted).andReturn().response.status }
            Thread.sleep(2000)
            assertThat(change).isNotDone()
        }

        assertThat(change.get(10, TimeUnit.SECONDS)).isEqualTo(409)
        assertThat(column(email, "token_version")).isEqualTo(0)
    }

    @Test
    fun `email changes share the password-check limit`() {
        val (_, cookies) = register()

        repeat(5) { changeEmail(cookies, newAddress(), "wrongPassword").andExpect { status { isBadRequest() } } }
        changeEmail(cookies, newAddress()).andExpect { status { isTooManyRequests() } }
    }

    // ── admin deactivation ───────────────────────────────────────────

    private fun userId(email: String) = column(email, "id") as UUID

    private fun admin(): Pair<String, Array<Cookie>> {
        val (email, _) = register()
        jdbc.update("UPDATE users SET role = 'ADMIN' WHERE email = ?", email)
        return email to login(email, "password123").andReturn().response.cookies
    }

    private fun act(action: String, email: String, cookies: Array<Cookie>) =
        post("/api/admin/users/${userId(email)}/$action", emptyMap(), *cookies)

    private fun expectDeactivated(result: ResultActionsDsl) {
        result.andExpect {
            status { isForbidden() }
            jsonPath("$.error") { value("AccountDeactivatedException") }
            jsonPath("$.message") { value("This account has been deactivated. Contact the site administrator.") }
        }
    }

    private fun expectPending(email: String) {
        login(email, "password123").andExpect {
            status { isForbidden() }
            jsonPath("$.error") { value("AccountPendingDeletionException") }
        }
    }

    private fun cancelByPassword(email: String) =
        post("/api/account/cancel-deletion", mapOf("email" to email, "password" to "password123"))

    @Test
    fun `a deactivated user stays out until reactivated, even after a password reset`() {
        val (_, adminCookies) = admin()
        val (email, cookies) = register()

        act("soft-delete", email, adminCookies).andExpect { status { isOk() } }
        val original = column(email, "deletion_requested_at")
        act("soft-delete", email, adminCookies).andExpect { status { isOk() } }
        assertThat(column(email, "deletion_requested_at")).isEqualTo(original)

        expectDeactivated(login(email, "password123"))
        login(email, "wrongPassword").andExpect { status { isUnauthorized() } }
        post("/api/auth/refresh", emptyMap(), *cookies).andExpect { status { isUnauthorized() } }
        me(cookies.first { it.name == "nclex_token" }.value).andExpect { jsonPath("$.authenticated") { value(false) } }
        cancelByPassword(email).andExpect { status { isConflict() } }

        post("/api/auth/forgot-password", mapOf("email" to email)).andExpect { status { isOk() } }
        val token = outbox.nextToken("reset-password")
        post("/api/auth/reset-password", mapOf("token" to token, "newPassword" to "newPassword1"))
            .andExpect { status { isOk() } }
        expectDeactivated(login(email, "newPassword1"))

        act("reactivate", email, adminCookies).andExpect { status { isOk() } }
        act("reactivate", email, adminCookies).andExpect { status { isConflict() } }
        assertThat(column(email, "deletion_requested_at")).isNull()
        login(email, "newPassword1").andExpect { status { isOk() } }
        assertThat(
            jdbc.queryForObject(
                "SELECT count(*) FROM audit_log WHERE event_type = 'ADMIN_REACTIVATE' AND user_id = ? AND actor_id IS NOT NULL",
                Int::class.java, userId(email)
            )
        ).isPositive()
    }

    @Test
    fun `an account deactivated in the database cannot sign in or refresh`() {
        val (email, cookies) = register()
        jdbc.update("UPDATE users SET deletion_requested_at = now() WHERE email = ?", email)

        // The access cookie issued before the change no longer opens a protected endpoint.
        post("/api/account/delete", mapOf("confirmEmail" to email), *cookies).andExpect { status { isUnauthorized() } }
        expectDeactivated(login(email, "password123"))
        expectDeactivated(post("/api/auth/refresh", emptyMap(), *cookies))
        // The refusal committed the token removal.
        assertThat(rows("refresh_tokens", "user_id", userId(email))).isZero()
    }

    @Test
    fun `a student awaiting deletion who is then deactivated can cancel but not sign in`() {
        val (_, adminCookies) = admin()
        val (email, cookies) = register()
        post("/api/account/delete", mapOf("confirmEmail" to email), *cookies).andExpect { status { isOk() } }
        act("soft-delete", email, adminCookies).andExpect { status { isOk() } }

        expectPending(email)
        cancelByPassword(email).andExpect { status { isOk() } }
        expectDeactivated(login(email, "password123"))
    }

    @Test
    fun `reactivating keeps the student's own deletion pending and cancellable`() {
        val (_, adminCookies) = admin()
        val (email, cookies) = register()
        post("/api/account/delete", mapOf("confirmEmail" to email), *cookies).andExpect { status { isOk() } }
        val requested = column(email, "deletion_requested_at")
        act("reactivate", email, adminCookies).andExpect { status { isConflict() } }

        act("soft-delete", email, adminCookies).andExpect { status { isOk() } }
        act("reactivate", email, adminCookies).andExpect { status { isOk() } }

        assertThat(column(email, "deletion_requested_at")).isEqualTo(requested)
        expectPending(email)
        cancelByPassword(email).andExpect { status { isOk() } }
        assertThat(column(email, "deletion_requested_at")).isNull()
        login(email, "password123").andExpect { status { isOk() } }
    }

    @Test
    fun `an admin cannot deactivate themselves and students cannot use either action`() {
        val (adminEmail, adminCookies) = admin()
        val (email, cookies) = register()

        act("soft-delete", adminEmail, adminCookies).andExpect { status { isBadRequest() } }
        assertThat(column(adminEmail, "deletion_requested_at")).isNull()
        act("soft-delete", adminEmail, cookies).andExpect { status { isForbidden() } }
        act("reactivate", email, cookies).andExpect { status { isForbidden() } }
    }
}
