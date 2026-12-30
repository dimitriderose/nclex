package com.nclex.ngn

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.auth.JwtUtil
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.CsvSource
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.http.MediaType
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.get
import org.springframework.test.web.servlet.post
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID

/** Case results through the real security chain and PostgreSQL, into progress and the plan. */
@SpringBootTest(properties = ["nclex.account-deletion.cron=-", "nclex.snapshot.cron=-"])
@AutoConfigureMockMvc
@Testcontainers
class NgnResultIntegrationTest {

    companion object {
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

    private class Student(val id: UUID, val token: String)

    private fun newStudent(withStats: Boolean = true): Student {
        val id = UUID.randomUUID()
        jdbc.update("INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'hash')", id, "$id@example.com")
        if (withStats) jdbc.update("INSERT INTO user_stats (user_id) VALUES (?)", id)
        return Student(id, jwtUtil.createToken(id, "$id@example.com", "USER", 0))
    }

    private fun body(vararg changes: Pair<String, Any?>): Map<String, Any?> = mapOf(
        "caseId" to "case-1",
        "questionId" to "q1",
        "topic" to "Sepsis",
        "ncjmmStep" to "Recognize Cues",
        "score" to 1,
        "maxScore" to 2,
        "answeredAt" to Instant.now().toString()
    ) + changes

    private fun send(student: Student, body: Map<String, Any?>) = mvc.post("/api/ngn/results") {
        header("Authorization", "Bearer ${student.token}")
        contentType = MediaType.APPLICATION_JSON
        content = json.writeValueAsString(body)
    }

    private fun read(student: Student, url: String): JsonNode = json.readTree(
        mvc.get(url) { header("Authorization", "Bearer ${student.token}") }
            .andExpect { status { isOk() } }.andReturn().response.contentAsString
    )

    private fun results(student: Student) =
        jdbc.queryForList("SELECT * FROM ngn_results WHERE user_id = ?", student.id)

    private fun stats(student: Student) =
        jdbc.queryForMap("SELECT * FROM user_stats WHERE user_id = ?", student.id)

    @Test
    fun `the built-in cases need a login`() {
        mvc.get("/api/ngn/built-in").andExpect { status { isUnauthorized() } }
        assertThat(read(newStudent(), "/api/ngn/built-in").map { it["id"].asText() }).contains("hf-case-1")
    }

    @Test
    fun `a saved result counts toward progress, readiness and the study plan`() {
        val student = newStudent()
        // 49 earlier answers in two topics: the case result is the 50th, in a third.
        val history = List(49) {
            val topic = if (it % 2 == 0) "Management of Care" else "Basic Care and Comfort"
            mapOf("topic" to topic, "correct" to true, "timestamp" to Instant.now().minus(2, ChronoUnit.DAYS).toString())
        }
        jdbc.update("UPDATE user_stats SET history = ?::jsonb WHERE user_id = ?", json.writeValueAsString(history), student.id)
        val locked = read(student, "/api/readiness")
        assertThat(locked.has("score")).isFalse()
        assertThat(locked["unlock"]["questionsAnswered"].asInt()).isEqualTo(49)

        send(student, body()).andExpect { status { isNoContent() } }

        val progress = read(student, "/api/progress?timeZone=America/New_York")
        assertThat(progress["questionsAnswered"].asInt()).isEqualTo(50)
        assertThat(progress.has("readiness") || progress.has("readinessUnlock") || progress.has("readinessTrend")).isFalse()
        val caseTopic = progress["topics"].single { it["topic"].asText() == "Physiological Adaptation" }
        assertThat(caseTopic["correct"].asDouble()).isEqualTo(0.5)
        assertThat(progress["ncjmmSteps"][0]["step"].asText()).isEqualTo("recognize_cues")
        assertThat(progress["ncjmmSteps"][0]["total"].asInt()).isEqualTo(1)
        assertThat(progress["activity"].last()["count"].asInt()).isEqualTo(1)

        val score = read(student, "/api/readiness")["score"].asDouble()
        assertThat(score).isPositive()
        val saved = stats(student)
        assertThat(saved["readiness_score"] as Double).isEqualTo(score)
        assertThat(saved["last_active_at"]).isNotNull()

        val plan = read(student, "/api/study-plan")
        assertThat(plan["answeredToday"].asInt()).isEqualTo(1)
    }

    @Test
    fun `sending a result again keeps the first and leaves the stats alone`() {
        val student = newStudent()
        send(student, body()).andExpect { status { isNoContent() } }
        val before = stats(student)

        send(student, body("score" to 2)).andExpect { status { isNoContent() } }

        assertThat(results(student).map { it["score"] }).containsExactly(1)
        assertThat(stats(student)["updated_at"]).isEqualTo(before["updated_at"])
        assertThat(stats(student)["last_active_at"]).isEqualTo(before["last_active_at"])
    }

    @Test
    fun `a result without a stats row is kept, with a future time and an unknown step cleaned up`() {
        val student = newStudent(withStats = false)
        val future = Instant.now().plus(2, ChronoUnit.DAYS)

        send(student, body("ncjmmStep" to "Guessing", "answeredAt" to future.toString()))
            .andExpect { status { isNoContent() } }

        val row = results(student).single()
        assertThat(row["ncjmm_step"]).isNull()
        assertThat((row["answered_at"] as java.sql.Timestamp).toInstant()).isBefore(Instant.now())
        assertThat(read(student, "/api/progress")["questionsAnswered"].asInt()).isEqualTo(1)
    }

    @ParameterizedTest
    @CsvSource(
        "Psychosocial Integrity, Psychosocial Integrity, Psychosocial Integrity",
        "Pharmacological and Parenteral Therapies, Pharmacological and Parenteral Therapies, Pharmacological Therapies",
        "Psychiatry, , Physiological Adaptation",
        ", , Physiological Adaptation"
    )
    fun `a result counts toward its category when it is a known one`(sent: String?, stored: String?, counted: String) {
        val student = newStudent()

        send(student, body("category" to sent)).andExpect { status { isNoContent() } }

        assertThat(results(student).single()["category"]).isEqualTo(stored)
        val topics = read(student, "/api/progress")["topics"]
        assertThat(topics.filter { it["total"].asInt() > 0 }.map { it["topic"].asText() }).containsExactly(counted)
    }

    @ParameterizedTest
    @CsvSource(
        "caseId,' '", "caseId,", "questionId,", "topic,' '", "score,-1", "score,3", "score,",
        "maxScore,0", "maxScore,101", "maxScore,", "answeredAt,yesterday", "answeredAt,"
    )
    fun `invalid results are refused`(field: String, value: String?) {
        val student = newStudent()

        send(student, body(field to value)).andExpect {
            status { isBadRequest() }
            jsonPath("$.error") { value("ValidationException") }
        }
        assertThat(results(student)).isEmpty()
    }

    @Test
    fun `strings that are too long are refused`() {
        val student = newStudent()

        listOf("caseId" to 101, "questionId" to 101, "topic" to 256).forEach { (field, length) ->
            send(student, body(field to "a".repeat(length))).andExpect { status { isBadRequest() } }
        }
    }

    @Test
    fun `deleting the user removes their results`() {
        val student = newStudent()
        send(student, body()).andExpect { status { isNoContent() } }

        jdbc.update("DELETE FROM users WHERE id = ?", student.id)

        assertThat(results(student)).isEmpty()
    }
}
