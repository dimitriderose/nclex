package com.nclex.admin

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import jakarta.servlet.http.Cookie
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.within
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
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
import java.net.URLEncoder
import java.time.Instant
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import java.util.UUID

/** The dashboard's figures and the admin filters against seeded rows, each number worked out by hand. */
@SpringBootTest(properties = ["nclex.account-deletion.cron=-", "nclex.snapshot.cron=-", "nclex.answer-check.batch-size=0"])
@AutoConfigureMockMvc
@Testcontainers
class AdminKpiIntegrationTest {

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
    @Autowired private lateinit var kpis: KpiService

    private lateinit var cookies: Array<Cookie>
    private lateinit var admin: UUID
    private val now = Instant.now()

    private fun ago(days: Long, hours: Long = 0) =
        now.minus(days, ChronoUnit.DAYS).minus(hours, ChronoUnit.HOURS).atOffset(ZoneOffset.UTC)

    /** The start of that UTC day, as the filters take it. */
    private fun start(daysAgo: Long) = ago(daysAgo).toLocalDate().atStartOfDay().toInstant(ZoneOffset.UTC).toString()

    private fun wipe() = listOf(
        "question_reports", "flagged_questions", "question_attempts", "ngn_results", "generated_questions",
        "reading_positions", "user_stats", "audit_log", "users"
    ).forEach { jdbc.update("DELETE FROM $it") }

    @BeforeEach
    fun setUp() {
        wipe()
        val login = mapOf("email" to "boss@example.com", "password" to "password123")
        assertThat(send(HttpMethod.POST, "/api/auth/register", null, login + ("ageConfirmed" to true)).status).isEqualTo(200)
        jdbc.update("UPDATE users SET role = 'ADMIN', created_at = ?", ago(100))
        admin = jdbc.queryForObject("SELECT id FROM users", UUID::class.java)!!
        cookies = send(HttpMethod.POST, "/api/auth/login", null, login).cookies
        jdbc.update("DELETE FROM audit_log")
        jdbc.update("DELETE FROM user_stats")
    }

    private class Reply(val status: Int, val text: String, val cookies: Array<Cookie>)

    private fun send(method: HttpMethod, url: String, cookies: Array<Cookie>?, body: Any? = null): Reply {
        val builder = request(method, URI(url)).header("X-Real-IP", "10.2.0.${++clients % 250}")
        if (cookies != null) builder.cookie(*cookies)
        if (body != null) builder.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))
        val response = mvc.perform(builder).andReturn().response
        return Reply(response.status, response.contentAsString, response.cookies)
    }

    private fun get(url: String): JsonNode {
        val reply = send(HttpMethod.GET, url, cookies)
        assertThat(reply.status).describedAs("$url ${reply.text}").isEqualTo(200)
        return json.readTree(reply.text)
    }

    // MockMvc leaves a + as it is, so spaces must go as %20.
    private fun encode(value: String) = URLEncoder.encode(value, Charsets.UTF_8).replace("+", "%20")

    // ── Seeding ──────────────────────────────────────────────────────

    private fun user(email: String, createdDaysAgo: Long): UUID {
        val id = UUID.randomUUID()
        jdbc.update(
            "INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, 'x', ?)",
            id, email, ago(createdDaysAgo)
        )
        return id
    }

    private fun stats(userId: UUID, readiness: Double, activeDaysAgo: Long, topics: String = "{}", steps: String = "{}") =
        jdbc.update(
            """INSERT INTO user_stats (user_id, readiness_score, last_active_at, topic_scores, ncjmm_scores, streak)
               VALUES (?, ?, ?, ?::jsonb, ?::jsonb, 99)""",
            userId, readiness, ago(activeDaysAgo), topics, steps
        )

    private fun audit(
        type: String, user: UUID? = null, actor: UUID? = null, metadata: String = "{}",
        at: java.time.OffsetDateTime = ago(0)
    ) = jdbc.update(
        "INSERT INTO audit_log (event_type, user_id, actor_id, metadata, created_at) VALUES (?, ?, ?, ?::jsonb, ?)",
        type, user, actor, metadata, at
    )

    private fun question(type: String, step: String?, createdDaysAgo: Long): UUID {
        val id = UUID.randomUUID()
        jdbc.update(
            """INSERT INTO generated_questions (id, topic, question_type, difficulty, ncjmm_step, stem, options,
                   correct_answer, rationale, content_hash, created_at)
               VALUES (?, 'Pharmacology', ?, 'medium', ?, 's', '[]', '{}', 'r', ?, ?)""",
            id, type, step, id.toString(), ago(createdDaysAgo)
        )
        return id
    }

    private fun attempt(user: UUID, question: UUID, daysAgo: Long) = jdbc.update(
        "INSERT INTO question_attempts (id, user_id, question_id, correct, credit, attempted_at) VALUES (?, ?, ?, true, 1, ?)",
        UUID.randomUUID(), user, question, ago(daysAgo)
    )

    private fun ngn(user: UUID, case: String, step: String, daysAgo: Long, question: String = step) = jdbc.update(
        """INSERT INTO ngn_results (user_id, case_id, question_id, topic, ncjmm_step, score, max_score, answered_at)
           VALUES (?, ?, ?, 't', ?, 1, 1, ?)""",
        user, case, question, step, ago(daysAgo)
    )

    private fun report(user: UUID?, reason: String, topic: String, data: Map<String, Any>, daysAgo: Long,
                       status: String = "PENDING"): UUID {
        val id = UUID.randomUUID()
        jdbc.update(
            """INSERT INTO question_reports (id, user_id, question_topic, report_reason, question_data, status, created_at)
               VALUES (?, ?, ?, ?, ?::jsonb, ?, ?)""",
            id, user, topic, reason, json.writeValueAsString(data), status, ago(daysAgo)
        )
        return id
    }

    private fun flag(user: UUID, category: String, topic: String) = jdbc.update(
        "INSERT INTO flagged_questions (user_id, topic, question, category) VALUES (?, ?, '{}', ?)",
        user, topic, category
    )

    private fun position(user: UUID, key: String, position: String) = jdbc.update(
        "INSERT INTO reading_positions (user_id, content_key, position, updated_at) VALUES (?, ?, ?::jsonb, ?)",
        user, key, position, ago(1)
    )

    private inner class Students {
        val alice = user("alice_a@example.com", 20)
        val bob = user("bob%b@example.com", 10)
        val carol = user("=carol@example.com", 40)
        val dave = user("dave@example.com", 0)
    }

    // ── Figures ──────────────────────────────────────────────────────

    @Test
    fun `every figure is zero or empty on an empty database`() {
        wipe()

        val figures = kpis.figures()

        assertThat(figures.retention).isEqualTo(RetentionDto(0, 0, 90))
        assertThat(figures.streaks).isEqualTo(StreaksDto(0, 0, 0, 0))
        assertThat(figures.totalQuestionsAnswered).isZero()
        assertThat(figures.questionTypes).isEmpty()
        assertThat(figures.readinessBands.map { it.band to it.count })
            .containsExactly("Low" to 0L, "Borderline" to 0L, "High" to 0L, "Very High" to 0L)
        assertThat(figures.weakestStep).isNull()
        assertThat(figures.weakestTopics).isEmpty()
        assertThat(figures.claudeCostThisMonth).isZero()
        assertThat(figures.claudeCallsThisMonth).isZero()
        assertThat(figures.rateLimitHitsByHour).hasSize(24).allSatisfy { assertThat(it.count).isZero() }
        assertThat(figures.lastCacheRefresh).isNull()
        assertThat(figures.stepReportRates).hasSize(6).allSatisfy { assertThat(it.reports + it.answers).isZero() }
        assertThat(figures.caseCompletion).isEqualTo(CaseCompletionDto(0, 0))
        assertThat(figures.mostReportedDrugs).isEmpty()
        assertThat(figures.mostFlaggedTopics).isEmpty()
        assertThat(kpis.textbookUsage()).isEmpty()
    }

    @Test
    fun `people, activity and questions are counted`(): Unit = with(Students()) {
        stats(alice, 95.0, 0)
        stats(bob, 60.0, 3)
        stats(carol, 0.0, 20)
        // Retention: alice and carol came back on a later day; bob only had an admin act, or came back too late.
        audit("USER_LOGIN", alice, at = ago(18))
        audit("ADMIN_ROLE_CHANGE", bob, admin, at = ago(8))
        audit("USER_LOGIN", bob, at = ago(2))
        audit("USER_LOGOUT", carol, carol, at = ago(39))
        audit("USER_REGISTERED", admin, at = ago(100))
        val mc = question("mc", "analyze_cues", 0)
        val dosage = question("dosage", null, 5)
        // alice: four days running, bob: two ending yesterday, carol: stopped, dave: eight days running.
        attempt(alice, mc, 0); attempt(alice, mc, 1); attempt(alice, dosage, 2)
        ngn(alice, "c1", "evaluate_outcomes", 3)
        ngn(alice, "c1", "recognize_cues", 0)
        ngn(bob, "c2", "recognize_cues", 1)
        attempt(bob, mc, 1); attempt(bob, mc, 2)
        (2L..9L).forEach { attempt(carol, dosage, it) }
        (0L..7L).forEach { attempt(dave, mc, it) }

        val body = get("/api/admin/kpis")

        assertThat(body["totalUsers"].asInt()).isEqualTo(5)
        assertThat(body["signupsThisWeek"].asInt()).isEqualTo(1)
        assertThat(body["signupsThisMonth"].asInt()).isEqualTo(3)
        assertThat(body["activeUsersThisWeek"].asInt()).isEqualTo(2)
        assertThat(body["activeUsersThisMonth"].asInt()).isEqualTo(3)
        // The admin, registered 100 days ago, is older than the audit log's retention.
        assertThat(body["retention"].toString()).isEqualTo("""{"cohort":3,"returned":2,"withinDays":90}""")
        assertThat(body["streaks"].toString()).isEqualTo("""{"none":2,"days1to3":1,"days4to7":1,"over7":1}""")
        assertThat(body["totalQuestionsAnswered"].asInt()).isEqualTo(24)
        assertThat(body["questionTypes"].map { it["type"].asText() to it["count"].asInt() })
            .containsExactly("mc" to 12, "dosage" to 9, "ngn" to 3)
        assertThat(body["readinessBands"].map { it["count"].asInt() }).containsExactly(0, 1, 0, 1)
        assertThat(body["questionsWrittenToday"].asInt()).isEqualTo(1)
        assertThat(body["caseCompletion"].toString()).isEqualTo("""{"started":0,"finished":0}""")
        assertThat(body["stepReportRates"].associate { it["step"].asText() to it["answers"].asInt() })
            .containsEntry("analyze_cues", 12).containsEntry("recognize_cues", 2)
            .containsEntry("evaluate_outcomes", 1).containsEntry("take_action", 0)
    }

    @Test
    fun `retention counts only accounts whose first week the audit log still holds`() {
        wipe()
        // Came back on day 2; for the older two, that row would be gone or going.
        fun returned(createdDaysAgo: Long) {
            val id = user("$createdDaysAgo@example.com", createdDaysAgo)
            audit("USER_LOGIN", id, at = ago(createdDaysAgo - 2))
        }
        returned(89)
        returned(91)
        // Older than the retention with its rows expired: it must not count as not returned.
        user("expired@example.com", 200)

        assertThat(kpis.figures().retention).isEqualTo(RetentionDto(1, 1, 90))
    }

    @Test
    fun `case completion covers the built-in cases only`(): Unit = with(Students()) {
        // Finished: the last question answered.
        ngn(alice, "sepsis-case-1", "recognize_cues", 1, "q1")
        ngn(alice, "sepsis-case-1", "evaluate_outcomes", 1, "q6")
        ngn(bob, "sepsis-case-1", "recognize_cues", 1, "q1")
        // The one-question cases have no evaluate_outcomes step.
        ngn(bob, "hf-case-1", "analyze_cues", 1, "q1")
        // Generated cases, finished or not, are left out.
        ngn(carol, UUID.randomUUID().toString(), "evaluate_outcomes", 1)
        ngn(carol, UUID.randomUUID().toString(), "recognize_cues", 1)

        assertThat(kpis.figures().caseCompletion).isEqualTo(CaseCompletionDto(started = 3, finished = 2))
    }

    @Test
    fun `weak spots leave out junk and tallies under ten`(): Unit = with(Students()) {
        stats(
            alice, 0.0, 0,
            topics = """{"Management of Care": {"correct": 9, "total": 10},
                "Psychosocial Integrity": {"correct": 2, "total": 12},
                "Basic Care and Comfort": {"correct": 20, "total": 10}, "Made up": {"correct": 0, "total": 99}}""",
            steps = """{"Recognize Cues": {"correct": 3, "total": 6}, "Analyze Cues": {"correct": 1, "total": 5},
                "Take Action": "junk", "Bogus": {"correct": 0, "total": 100}}"""
        )
        stats(
            bob, 0.0, 0,
            topics = """{"Management of Care": {"correct": 1, "total": 10},
                "Safety and Infection Control": {"correct": 3, "total": 9}}""",
            steps = """{"Recognize Cues": {"correct": 2, "total": 4}, "Analyze Cues": {"correct": "x", "total": 50}}"""
        )
        stats(carol, 0.0, 0, topics = "[1]", steps = "\"junk\"")

        val figures = kpis.figures()

        assertThat(figures.weakestStep).isEqualTo(AccuracyDto("Recognize Cues", 5.0, 10))
        assertThat(figures.weakestTopics).containsExactly(
            AccuracyDto("Psychosocial Integrity", 2.0, 12), AccuracyDto("Management of Care", 10.0, 20)
        )
    }

    @Test
    fun `claude calls are priced by model, and those without tokens at the average`() {
        val million = 1_000_000
        // $2 + $1
        audit("CLAUDE_CALL", metadata = """{"model": "claude-sonnet-5-6", "inputTokens": $million, "outputTokens": 100000}""")
        // $0.10 + $0.50 + $0.125 + $0.005
        audit(
            "CLAUDE_CHAT", at = ago(3),
            metadata = """{"model": "claude-haiku-5-5", "inputTokens": $million, "outputTokens": $million,
                "cacheWriteTokens": $million, "cacheReadTokens": $million}"""
        )
        // $2
        audit("CLAUDE_CALL", at = ago(20), metadata = """{"model": "claude-opus-5-6", "inputTokens": 500000}""")
        audit("CLAUDE_CALL")
        audit("CLAUDE_CHAT", at = ago(3), metadata = """{"model": "claude-sonnet-5-6", "inputTokens": "junk"}""")
        audit("CLAUDE_CALL", at = ago(40), metadata = """{"inputTokens": $million}""")

        val figures = kpis.figures()

        // The average of the three with tokens is 5.73 / 3 = 1.91.
        assertThat(figures.claudeCostToday).isCloseTo(4.91, within(1e-9))
        assertThat(figures.claudeCostThisWeek).isCloseTo(7.55, within(1e-9))
        assertThat(figures.claudeCostThisMonth).isCloseTo(9.55, within(1e-9))
        assertThat(figures.claudeCallsThisWeek).isEqualTo(4)
        assertThat(figures.claudeCallsThisMonth).isEqualTo(5)
        assertThat(figures.claudeCallsWithoutTokens).isEqualTo(2)

        jdbc.update("DELETE FROM audit_log")
        audit("CLAUDE_CALL")
        assertThat(kpis.figures().claudeCostToday).isCloseTo(0.006, within(1e-12))
    }

    @Test
    fun `failed calls are counted, but cost nothing and are not averaged`() {
        audit("CLAUDE_CALL", metadata = """{"model": "claude-sonnet-5-6", "inputTokens": 1000000}""")
        audit("CLAUDE_CALL", metadata = """{"failed": true}""")
        audit("CLAUDE_CHAT", metadata = """{"model": "claude-sonnet-5-6", "failed": true}""")
        // $2 at the average of the one call with tokens.
        audit("CLAUDE_CALL")

        val figures = kpis.figures()

        assertThat(figures.claudeCallsThisMonth).isEqualTo(4)
        assertThat(figures.claudeCallsWithoutTokens).isEqualTo(1)
        assertThat(figures.claudeCostThisMonth).isCloseTo(4.0, within(1e-9))

        jdbc.update("DELETE FROM audit_log")
        audit("CLAUDE_CALL", metadata = """{"failed": true}""")
        assertThat(kpis.figures().claudeCostThisMonth).isZero()
    }

    @Test
    fun `rate limit hits by hour and the newest cache refresh`() {
        audit("RATE_LIMIT_HIT")
        audit("RATE_LIMIT_HIT", at = ago(0, 2))
        audit("RATE_LIMIT_HIT", at = ago(0, 2))
        audit("RATE_LIMIT_HIT", at = ago(0, 30))
        audit("CACHE_REFRESH_COMPLETE", at = ago(2), metadata = """{"totalSuccess": 1, "totalFailed": 1}""")
        audit("CACHE_REFRESH_COMPLETE", at = ago(1), metadata = """{"totalSuccess": 40, "totalFailed": 2}""")

        val figures = kpis.figures(now)

        val hours = figures.rateLimitHitsByHour
        assertThat(hours.map { it.hour }).isSorted.hasSize(24)
        assertThat(hours.last().hour).isEqualTo(now.truncatedTo(ChronoUnit.HOURS))
        assertThat(hours.map { it.count }).isEqualTo(List(21) { 0L } + listOf(2L, 0L, 1L))
        assertThat(figures.lastCacheRefresh!!.refreshed).isEqualTo(40)
        assertThat(figures.lastCacheRefresh!!.failed).isEqualTo(2)
    }

    private fun Students.reports(): List<UUID> = listOf(
        report(
            alice, "Clinically incorrect answer", "Pharm",
            mapOf("stem" to "A client on Warfarin and aspirin. Warfarin again?", "ncjmmStep" to "analyze_cues"), 0
        ),
        report(bob, "Wrong rationale", "Cardiac", mapOf("stem" to "warfarin teaching", "ncjmmStep" to "Analyze Cues"), 10),
        report(
            carol, "Other", "Pharm",
            mapOf("stem" to "metformin and insulin glargine, not prewarfarin", "ncjmmStep" to "analyze_cues"), 2,
            "DISMISSED"
        ),
        report(null, "Wrong rationale", "Pharm", mapOf("stem" to 5, "ncjmmStep" to 7), 40)
    )

    @Test
    fun `reports and flags are summed up`(): Unit = with(Students()) {
        reports()
        flag(alice, "GUESSED", "Cardiac"); flag(bob, "CONFUSED", "Cardiac")
        flag(alice, "REVIEW", "Pharm"); flag(bob, "GUESSED", "Pharm")
        flag(alice, "WRONG", "Other")

        val figures = kpis.figures()

        assertThat(figures.unreviewedReports).isEqualTo(3)
        assertThat(figures.stepReportRates.filter { it.reports > 0 }.map { it.step to it.reports })
            .containsExactly("analyze_cues" to 2L)
        assertThat(figures.mostReportedDrugs).containsExactly(
            NameCountDto("warfarin", 2), NameCountDto("aspirin", 1),
            NameCountDto("insulin glargine", 1), NameCountDto("metformin", 1)
        )
        assertThat(figures.mostFlaggedTopics).containsExactly(NameCountDto("Cardiac", 2), NameCountDto("Pharm", 2))
    }

    @Test
    fun `textbook usage averages what can be read of each position`(): Unit = with(Students()) {
        position(alice, "a", """{"page": 0, "totalPages": 10}""")
        position(bob, "a", """{"page": 4, "totalPages": 10}""")
        position(carol, "a", """{"page": 2, "totalPages": "many"}""")
        position(dave, "a", """{"page": "x"}""")
        position(alice, "b", """{"page": 20, "totalPages": 10}""")
        position(bob, "b", """{"page": -1, "totalPages": 10}""")
        position(carol, "b", """{"page": 1e400}""")
        position(dave, "b", """{"page": 1, "totalPages": 0}""")
        position(alice, "c", """{"scroll": [1]}""")

        val books = get("/api/admin/textbook-usage")

        assertThat(books.map { it["contentKey"].asText() }).containsExactly("a", "b")
        assertThat(books[0]["readers"].asInt()).isEqualTo(3)
        assertThat(books[0]["averagePage"].asDouble()).isEqualTo(3.0)
        assertThat(books[0]["averagePercent"].asDouble()).isEqualTo(30.0)
        assertThat(books[1]["readers"].asInt()).isEqualTo(2)
        assertThat(books[1]["averagePage"].asDouble()).isEqualTo(11.5)
        assertThat(books[1]["averagePercent"].asDouble()).isEqualTo(100.0)
        assertThat(Instant.parse(books[0]["lastReadAt"].asText())).isBefore(now)

        jdbc.update("DELETE FROM reading_positions")
        position(alice, "d", """{"page": 3}""")
        assertThat(get("/api/admin/textbook-usage")[0]["averagePercent"].isNull).isTrue()
    }

    // ── Filters ──────────────────────────────────────────────────────

    @Test
    fun `users are filtered by role, sign-up day, readiness and literal search`() {
        with(Students()) {
            stats(alice, 95.0, 0)
            stats(bob, 60.0, 0)
            stats(carol, 0.0, 0)
        }
        val alice = "alice_a@example.com"
        val bob = "bob%b@example.com"
        val carol = "=carol@example.com"
        val dave = "dave@example.com"
        val boss = "boss@example.com"
        fun emails(query: String) = get("/api/admin/users?$query")["users"].map { it["email"].asText() }

        assertThat(emails("")).containsExactly(dave, bob, alice, carol, boss)
        assertThat(emails("role=ADMIN")).containsExactly(boss)
        assertThat(emails("role=USER&search=CAROL")).containsExactly(carol)
        assertThat(emails("search=${encode("%")}")).containsExactly(bob)
        assertThat(emails("search=_")).containsExactly(alice)
        assertThat(emails("search=${encode("\\")}")).isEmpty()
        assertThat(emails("createdFrom=${start(20)}&createdTo=${start(9)}")).containsExactly(bob, alice)
        assertThat(emails("createdFrom=${start(0)}")).containsExactly(dave)
        assertThat(emails("createdTo=${start(39)}")).containsExactly(carol, boss)
        assertThat(emails("readiness=none")).containsExactly(dave, carol, boss)
        assertThat(emails("readiness=Borderline")).containsExactly(bob)
        assertThat(emails("readiness=${encode("Very High")}")).containsExactly(alice)
        assertThat(emails("readiness=Low")).isEmpty()
        assertThat(emails("readiness=High")).isEmpty()
        assertThat(emails("readiness=none&search=a&role=USER")).containsExactly(dave, carol)
        assertThat(get("/api/admin/users?role=USER&size=1&page=1")["totalElements"].asInt()).isEqualTo(4)

        listOf(
            "role=ROOT", "createdFrom=yesterday", "createdFrom=2026-01-01", "createdTo=2026-13-01T00:00:00Z",
            "createdTo=%2B999999999-12-31T00:00:00Z", "readiness=Medium"
        )
            .forEach { assertThat(send(HttpMethod.GET, "/api/admin/users?$it", cookies).status).isEqualTo(400) }
    }

    @Test
    fun `the audit log names people, filters by address and writes safe CSV`(): Unit = with(Students()) {
        audit("ADMIN_ROLE_CHANGE", bob, admin, at = ago(3))
        audit("USER_LOGIN", carol, at = ago(2))
        audit("CACHE_REFRESH_COMPLETE", at = ago(1))
        fun rows(query: String) = get("/api/admin/audit-log?$query")["logs"]

        val all = rows("")
        assertThat(all.map { it["userEmail"].textValue() }).containsExactly(null, "=carol@example.com", "bob%b@example.com")
        assertThat(all.map { it["actorEmail"].textValue() }).containsExactly(null, null, "boss@example.com")
        assertThat(rows("email=BOSS").map { it["eventType"].asText() }).containsExactly("ADMIN_ROLE_CHANGE")
        assertThat(rows("email=${encode("b%b")}").map { it["eventType"].asText() }).containsExactly("ADMIN_ROLE_CHANGE")
        assertThat(rows("email=carol&eventType=USER_LOGIN&userId=$carol")).hasSize(1)
        assertThat(rows("email=_")).isEmpty()

        val csv = send(HttpMethod.GET, "/api/admin/audit-log/export?email=carol", cookies).text.trimEnd().lines()
        assertThat(csv).hasSize(2)
        assertThat(csv[0]).endsWith(",metadata,user_email,actor_email")
        assertThat(csv[1]).endsWith(",\"{}\",'=carol@example.com,")
    }

    @Test
    fun `reports are filtered, and name their reporter only in part`(): Unit = with(Students()) {
        val (first, second, third, orphan) = reports()
        fun listed(query: String) = get("/api/admin/reports?$query")["reports"]
        fun ids(query: String) = listed(query).map { UUID.fromString(it["id"].asText()) }

        assertThat(ids("")).containsExactly(first, second, orphan)
        assertThat(listed("").map { it["reporter"].textValue() }).containsExactly("ali***", "bob***", null)
        assertThat(listed("status=DISMISSED").map { it["reporter"].textValue() }).containsExactly("=ca***")
        assertThat(ids("status=DISMISSED")).containsExactly(third)
        assertThat(ids("reason=${encode("Wrong rationale")}")).containsExactly(second, orphan)
        assertThat(ids("topic=Pharm")).containsExactly(first, orphan)
        assertThat(ids("from=${start(10)}&to=${start(9)}")).containsExactly(second)
        assertThat(ids("from=${start(10)}")).containsExactly(first, second)
        assertThat(ids("to=${start(10)}&topic=Pharm")).containsExactly(orphan)
        assertThat(get("/api/admin/reports?topic=Pharm&size=1")["totalElements"].asInt()).isEqualTo(2)
        listOf("from=soon", "to=${start(0).substringBefore('T')}").forEach {
            assertThat(send(HttpMethod.GET, "/api/admin/reports?$it", cookies).status).isEqualTo(400)
        }

        // Another student's report on the same question counts, though the filter leaves it out.
        report(carol, "Wrong rationale", "Other topic", mapOf("stem" to "warfarin teaching"), 0)
        assertThat(listed("topic=Cardiac").single()["matchingReports"].asInt()).isEqualTo(2)

        val bank = question("mc", null, 0)
        val acted = report(dave, "Other", "t", mapOf("id" to bank.toString(), "stem" to "s"), 0)
        val pulled = send(HttpMethod.POST, "/api/admin/reports/$acted/pull", cookies)
        assertThat(json.readTree(pulled.text)["reporter"].asText()).isEqualTo("dav***")
    }
}
