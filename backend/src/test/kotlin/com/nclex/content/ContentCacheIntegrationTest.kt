package com.nclex.content

import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.exam.ExamSimulationService
import com.nclex.question.QuestionGenerationService
import com.nclex.scheduled.ContentCacheRefreshService
import com.nclex.scheduled.FakeContentSources
import com.nclex.scheduled.FakeContentSources.Reply
import jakarta.servlet.http.Cookie
import org.assertj.core.api.Assertions.assertThat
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
import org.springframework.test.web.servlet.get
import org.springframework.test.web.servlet.post
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** The content cache through the real application context, security chain and PostgreSQL. */
@SpringBootTest(properties = ["nclex.account-deletion.cron=-", "nclex.claude.api-key=test-key"])
@AutoConfigureMockMvc
@Testcontainers
class ContentCacheIntegrationTest {

    companion object {
        private var clients = 0
        private val sources = FakeContentSources()

        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")

        @JvmStatic
        @DynamicPropertySource
        fun registerProperties(registry: DynamicPropertyRegistry) {
            registry.add("spring.datasource.url", postgres::getJdbcUrl)
            registry.add("spring.datasource.username", postgres::getUsername)
            registry.add("spring.datasource.password", postgres::getPassword)
            registry.add("nclex.cache.fda-base-url", sources::url)
            registry.add("nclex.cache.medlineplus-search-base-url", sources::url)
            registry.add("nclex.cache.rxnorm-base-url", sources::url)
            registry.add("nclex.claude.api-url") { "${sources.url}/claude" }
        }

        /** The names practice sends; the exam's differ for pharmacology. */
        private val PRACTICE_CATEGORIES = listOf(
            "Pharmacological Therapies", "Management of Care", "Safety and Infection Control",
            "Health Promotion and Maintenance", "Psychosocial Integrity", "Basic Care and Comfort",
            "Reduction of Risk Potential", "Physiological Adaptation"
        )
    }

    @Autowired private lateinit var mvc: MockMvc
    @Autowired private lateinit var jdbc: JdbcTemplate
    @Autowired private lateinit var json: ObjectMapper
    @Autowired private lateinit var refreshService: ContentCacheRefreshService
    @Autowired private lateinit var questions: QuestionGenerationService

    @BeforeEach
    fun clean() {
        sources.reset()
        jdbc.update("DELETE FROM content_cache")
    }

    private fun signIn(admin: Boolean = false): Array<Cookie> {
        val email = "${UUID.randomUUID()}@example.com"
        fun post(url: String, extra: Map<String, Any> = emptyMap()) = mvc.post(url) {
            header("X-Real-IP", "10.1.0.${++clients}")
            contentType = MediaType.APPLICATION_JSON
            content = json.writeValueAsString(mapOf("email" to email, "password" to "password123") + extra)
        }.andExpect { status { isOk() } }.andReturn().response.cookies

        val cookies = post("/api/auth/register", mapOf("ageConfirmed" to true))
        if (!admin) return cookies
        jdbc.update("UPDATE users SET role = 'ADMIN' WHERE email = ?", email)
        return post("/api/auth/login")
    }

    private fun insert(key: String, expires: String = "now() + interval '1 day'") {
        jdbc.update(
            "INSERT INTO content_cache (content_key, source, data, expires_at) " +
                "VALUES (?, split_part(?, ':', 1), '{\"text\": \"stored\"}', $expires)",
            key, key
        )
    }

    private fun table() = jdbc.queryForList("SELECT * FROM content_cache ORDER BY content_key").toString()

    private fun count() = jdbc.queryForObject("SELECT COUNT(*) FROM content_cache", Int::class.java)!!

    @Test
    fun `a signed-in student cannot write or delete content`() {
        val student = signIn()
        insert("fda_labels:warfarin")
        insert("fda_labels:heparin", "now() - interval '1 day'")
        val before = table()

        for (url in listOf("/api/content", "/api/cache")) {
            for (key in listOf("fda_labels:warfarin", "fda_labels:new")) {
                val status = mvc.perform(
                    request(HttpMethod.PUT, url).cookie(*student).contentType(MediaType.APPLICATION_JSON)
                        .content("""{"contentKey":"$key","source":"fda_labels","data":{"text":"injected"}}""")
                ).andReturn().response.status
                assertThat(status).isGreaterThanOrEqualTo(400)
            }
            val status = mvc.perform(request(HttpMethod.DELETE, "$url/expired").cookie(*student)).andReturn().response.status
            assertThat(status).isGreaterThanOrEqualTo(400)
        }

        assertThat(table()).isEqualTo(before)
    }

    @Test
    fun `reading an expired entry is a 404 that leaves it in place`() {
        val student = signIn()
        insert("medlineplus:Falls")
        insert("medlineplus:Shock", "now() - interval '1 day'")

        mvc.get("/api/content/medlineplus:Falls") { cookie(*student) }.andExpect { status { isOk() } }
        mvc.get("/api/content/medlineplus:Shock") { cookie(*student) }.andExpect { status { isNotFound() } }

        assertThat(count()).isEqualTo(2)
    }

    @Test
    fun `an admin refresh runs in the background, one at a time`() {
        val admin = signIn(admin = true)
        fun refresh(query: String = "?source=rxnorm") =
            mvc.post("/api/admin/content-cache/refresh$query") { cookie(*admin) }

        mvc.get("/api/admin/content-cache") { cookie(*admin) }.andExpect {
            status { isOk() }
            jsonPath("$.length()") { value(3) }
            jsonPath("$[0].source") { value("fda_labels") }
            jsonPath("$[0].entryCount") { value(0) }
            jsonPath("$[0].expiredCount") { value(0) }
        }
        refresh("?source=nonsense").andExpect { status { isBadRequest() } }

        val finish = CountDownLatch(1)
        sources.override = {
            finish.await(20, TimeUnit.SECONDS)
            null
        }
        // Returns while the first fetch is still waiting.
        refresh().andExpect { status { isOk() }; jsonPath("$.status") { value("refresh_triggered") } }
        refresh().andExpect { status { isOk() }; jsonPath("$.status") { value("already_running") } }
        refresh("").andExpect { jsonPath("$.status") { value("already_running") } }
        assertThat(count()).isZero()

        finish.countDown()
        awaitIdle()
        assertThat(count()).isEqualTo(ContentCatalogue.subjects("rxnorm").size)

        // A second run updates the same rows in the real database.
        val firstUpdate = jdbc.queryForObject("SELECT MAX(updated_at) FROM content_cache", java.sql.Timestamp::class.java)!!
        refresh().andExpect { jsonPath("$.status") { value("refresh_triggered") } }
        awaitIdle()
        assertThat(count()).isEqualTo(ContentCatalogue.subjects("rxnorm").size)
        assertThat(jdbc.queryForObject("SELECT MIN(updated_at) FROM content_cache", java.sql.Timestamp::class.java))
            .isAfter(firstUpdate)
    }

    private fun awaitIdle() {
        repeat(600) {
            if (refreshService.reserve()) return refreshService.release()
            Thread.sleep(50)
        }
        error("The refresh did not finish")
    }

    /** The prompt sent to write a question; the fake Claude then fails, which ends the attempt. */
    private fun promptFor(topic: String, type: String = "mc"): String {
        sources.requests.clear()
        runCatching { questions.generateQuestion(topic, type, "medium", null, null, UUID.randomUUID().toString()) }
        val body = json.readTree(sources.requests.first { it.path == "/claude" }.body)
        return body["messages"][0]["content"].asText()
    }

    /** The stored entries in the prompt, by content key. Textbook passages are left out. */
    private fun citedKeys(prompt: String): List<String> {
        val sources = mapOf("FDA label" to "fda_labels", "MedlinePlus" to "medlineplus", "RxNorm" to "rxnorm")
        return Regex("""\[Source: (?!OpenRN )([^\]]+)]""").findAll(prompt)
            .map { match ->
                val (name, subject) = match.groupValues[1].split(": ", limit = 2)
                "${sources.getValue(name)}:$subject"
            }
            .toList()
    }

    @Test
    fun `every category name practice and the exam use reaches what the refresh stored`() {
        refreshService.refreshAllSources()

        val drugKeys = ContentCatalogue.DRUGS.flatMap(ContentCatalogue::keys)
        for (category in (PRACTICE_CATEGORIES + ExamSimulationService.TOPIC_DISTRIBUTION.keys).distinct()) {
            val topics = ContentCatalogue.HEALTH_TOPICS[category]
            val cited = citedKeys(promptFor(category))

            if (topics == null) {
                assertThat(cited).describedAs(category).isSubsetOf(drugKeys)
                // One drug is chosen for the question.
                assertThat(cited.map { it.substringAfter(':') }.distinct()).describedAs(category).hasSize(1)
            } else {
                assertThat(cited).describedAs(category).hasSize(3).isSubsetOf(topics.map { "medlineplus:$it" })
            }
        }
    }

    @Test
    fun `the scheduled run removes a row planted under a key outside the catalogue`() {
        insert("medlineplus:Heart Failure and my own notes")

        refreshService.refreshAllSources()

        assertThat(count()).isEqualTo(ContentCatalogue.SOURCES.sumOf { ContentCatalogue.subjects(it).size })
        assertThat(table()).doesNotContain("my own notes")
    }

    @Test
    fun `dosage and pharmacology questions use drugs under any category`() {
        insert("fda_labels:warfarin")
        insert("rxnorm:warfarin")
        insert("medlineplus:Falls")

        for (type in listOf("dosage", "pharmacology")) {
            assertThat(citedKeys(promptFor("Safety and Infection Control", type)))
                .containsExactly("fda_labels:warfarin", "rxnorm:warfarin")
        }
        assertThat(citedKeys(promptFor("Safety and Infection Control"))).containsExactly("medlineplus:Falls")
    }

    @Test
    fun `other topics are still searched by text, and expired rows are never used`() {
        insert("medlineplus:Heart Failure")
        insert("medlineplus:Shock", "now() - interval '1 day'")

        assertThat(citedKeys(promptFor("heart failure"))).containsExactly("medlineplus:Heart Failure")
        assertThat(citedKeys(promptFor("Psychosocial Integrity"))).isEmpty()
        assertThat(citedKeys(promptFor("Physiological Adaptation"))).containsExactly("medlineplus:Heart Failure")
    }
}
