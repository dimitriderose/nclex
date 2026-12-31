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
class RenameOralAntidiabeticsMigrationTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")
    }

    @Test
    fun `V33 renames the sub-topic on saved questions, whatever its case and punctuation, and no other`() {
        val dataSource = DriverManagerDataSource(postgres.jdbcUrl, postgres.username, postgres.password)
        fun flyway() = Flyway.configure().dataSource(dataSource)
        flyway().target("32").load().migrate()
        val jdbc = JdbcTemplate(dataSource)
        fun question(subtopic: String?): UUID {
            val id = UUID.randomUUID()
            jdbc.update(
                """INSERT INTO generated_questions (id, topic, subtopic, question_type, difficulty, stem, options,
                   correct_answer, rationale, content_hash)
                   VALUES (?, 't', ?, 'mc', 'easy', 'Stem', '[]', '{}', 'Why', ?)""",
                id, subtopic, id.toString()
            )
            return id
        }
        val old = listOf(question("Oral Antidiabetics"), question("ORAL-antidiabetics"), question("Oral antidiabetics "))
        val insulin = question("Insulin")
        val none = question(null)

        flyway().load().migrate()

        fun name(id: UUID): String? =
            jdbc.queryForMap("SELECT subtopic FROM generated_questions WHERE id = ?", id)["subtopic"] as String?
        assertThat(old.map(::name)).containsExactly(
            "Non-Insulin Diabetes Drugs", "Non-Insulin Diabetes Drugs", "Non-Insulin Diabetes Drugs"
        )
        assertThat(name(insulin)).isEqualTo("Insulin")
        assertThat(name(none)).isNull()
    }
}
