package com.nclex.repository

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.fasterxml.jackson.module.kotlin.readValue
import org.assertj.core.api.Assertions.assertThat
import org.flywaydb.core.Flyway
import org.junit.jupiter.api.Test
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.jdbc.datasource.DriverManagerDataSource
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.util.UUID

@Testcontainers
class WrongFlagDetailsMigrationTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")
    }

    private val json = jacksonObjectMapper()

    @Test
    fun `V38 adds the missing details to flags of missed questions`() {
        val dataSource = DriverManagerDataSource(postgres.jdbcUrl, postgres.username, postgres.password)
        fun flyway() = Flyway.configure().dataSource(dataSource)
        flyway().target("37").load().migrate()
        val jdbc = JdbcTemplate(dataSource)

        val user = UUID.randomUUID()
        jdbc.update("INSERT INTO users (id, email, password_hash) VALUES (?, 'a@b.c', 'h')", user)

        fun bankQuestion(step: String?, subtopic: String?, source: String?): UUID {
            val id = UUID.randomUUID()
            jdbc.update(
                """INSERT INTO generated_questions (id, topic, question_type, difficulty, stem, options, correct_answer,
                   rationale, content_hash, ncjmm_step, subtopic, source)
                   VALUES (?, 'Cardiac', 'mc', 'easy', 's', '[]', '{}', 'r', ?, ?, ?, ?)""",
                id, id.toString(), step, subtopic, source
            )
            return id
        }

        fun flag(questionId: UUID?, category: String = "WRONG", question: String = """{"stem": "s"}"""): UUID {
            val id = UUID.randomUUID()
            jdbc.update(
                "INSERT INTO flagged_questions (id, user_id, topic, question, category, question_id) " +
                    "VALUES (?, ?, 't', ?::jsonb, ?, ?)",
                id, user, question, category, questionId
            )
            return id
        }

        val full = bankQuestion("take_action", "Heart Failure", "OpenRN 1.1")
        val bare = bankQuestion(null, null, null)

        val filled = flag(full)
        val kept = flag(full, question = """{"stem": "s", "ncjmmStep": "recognize_cues", "source": "Old"}""")
        val unchanged = listOf(flag(bare), flag(null), flag(full, category = "REVIEW"))

        flyway().target("38").load().migrate()

        fun question(id: UUID): Map<String, Any> = json.readValue(
            jdbc.queryForObject("SELECT question::text FROM flagged_questions WHERE id = ?", String::class.java, id)!!
        )

        assertThat(question(filled)).isEqualTo(
            mapOf(
                "stem" to "s",
                "ncjmmStep" to "take_action",
                "ncjmmValidated" to true,
                "subtopic" to "Heart Failure",
                "source" to "OpenRN 1.1",
                "sourceKey" to "Cardiac"
            )
        )
        assertThat(question(kept))
            .containsEntry("ncjmmStep", "recognize_cues")
            .containsEntry("source", "Old")
            .containsEntry("subtopic", "Heart Failure")
        unchanged.forEach { assertThat(question(it)).isEqualTo(mapOf("stem" to "s")) }
    }
}
