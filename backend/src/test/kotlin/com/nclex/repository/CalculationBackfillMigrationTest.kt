package com.nclex.repository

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
class CalculationBackfillMigrationTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")
    }

    @Test
    fun `V12 copies the calculation onto WRONG dosage flags that lack it`() {
        val dataSource = DriverManagerDataSource(postgres.jdbcUrl, postgres.username, postgres.password)
        fun flyway() = Flyway.configure().dataSource(dataSource)
        flyway().target("9").load().migrate()
        val jdbc = JdbcTemplate(dataSource)

        val user = UUID.randomUUID()
        jdbc.update("INSERT INTO users (id, email, password_hash) VALUES (?, 'a@example.com', 'hash')", user)

        fun bankQuestion(correctAnswer: String): UUID {
            val id = UUID.randomUUID()
            jdbc.update(
                """
                INSERT INTO generated_questions
                    (id, topic, question_type, difficulty, stem, options, correct_answer, rationale, content_hash)
                VALUES (?, 't', 'mc', 'medium', 's', '[]', ?::jsonb, 'r', ?)
                """.trimIndent(),
                id, correctAnswer, id.toString()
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

        val dosage = bankQuestion("""{"correctOptionIds": [], "calculation": {"correctAnswer": 2.5, "unit": "mL"}}""")
        val mc = bankQuestion("""{"correctOptionIds": ["A"]}""")

        val dosageFlag = flag(dosage)
        val mcFlag = flag(mc)
        val unlinkedFlag = flag(null)
        val bookmarkFlag = flag(dosage, category = "BOOKMARK")
        val alreadyFilled = flag(dosage, question = """{"calculation": {"unit": "mg"}}""")

        flyway().load().migrate()

        fun question(id: UUID, path: String = "question") = jdbc.queryForObject(
            "SELECT ($path)::text FROM flagged_questions WHERE id = ?", String::class.java, id
        )

        assertThat(question(dosageFlag, "question -> 'calculation' ->> 'correctAnswer'")).isEqualTo("2.5")
        assertThat(question(dosageFlag, "question -> 'calculation' ->> 'unit'")).isEqualTo("mL")
        assertThat(question(dosageFlag, "question ->> 'stem'")).isEqualTo("s")
        listOf(mcFlag, unlinkedFlag, bookmarkFlag).forEach {
            assertThat(question(it)).isEqualTo("""{"stem": "s"}""")
        }
        assertThat(question(alreadyFilled)).isEqualTo("""{"calculation": {"unit": "mg"}}""")
    }
}
