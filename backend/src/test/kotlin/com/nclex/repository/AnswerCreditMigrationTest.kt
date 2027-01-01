package com.nclex.repository

import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.flywaydb.core.Flyway
import org.junit.jupiter.api.Test
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.jdbc.datasource.DriverManagerDataSource
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.util.UUID

@Testcontainers
class AnswerCreditMigrationTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")
    }

    @Test
    fun `V39 gives old answers the credit of their mark and lets an older backend keep writing`() {
        val dataSource = DriverManagerDataSource(postgres.jdbcUrl, postgres.username, postgres.password)
        fun flyway() = Flyway.configure().dataSource(dataSource)
        flyway().target("38").load().migrate()
        val jdbc = JdbcTemplate(dataSource)

        val user = UUID.randomUUID()
        jdbc.update("INSERT INTO users (id, email, password_hash) VALUES (?, 'a@b.c', 'h')", user)
        val question = UUID.randomUUID()
        jdbc.update(
            """INSERT INTO generated_questions (id, topic, question_type, difficulty, stem, options, correct_answer,
               rationale, content_hash) VALUES (?, 'Cardiac', 'sata', 'easy', 's', '[]', '{}', 'r', 'h')""",
            question
        )
        listOf(true, false).forEach {
            jdbc.update(
                "INSERT INTO question_attempts (id, user_id, question_id, correct) VALUES (?, ?, ?, ?)",
                UUID.randomUUID(), user, question, it
            )
        }

        flyway().target("39").load().migrate()

        assertThat(jdbc.queryForList("SELECT credit FROM question_attempts ORDER BY correct", Double::class.java))
            .containsExactly(0.0, 1.0)
        // A backend from before the column leaves it out.
        jdbc.update("DELETE FROM question_attempts")
        listOf(true, false).forEach {
            jdbc.update(
                "INSERT INTO question_attempts (id, user_id, question_id, correct) VALUES (?, ?, ?, ?)",
                UUID.randomUUID(), user, question, it
            )
        }
        assertThat(jdbc.queryForList("SELECT credit FROM question_attempts ORDER BY correct", Double::class.java))
            .containsExactly(0.0, 1.0)
        jdbc.update(
            "INSERT INTO question_attempts (id, user_id, question_id, correct, credit) VALUES (?, ?, ?, false, 0.5)",
            UUID.randomUUID(), user, question
        )
        assertThat(jdbc.queryForObject("SELECT MAX(credit) FROM question_attempts WHERE NOT correct", Double::class.java))
            .isEqualTo(0.5)
        // It maps this one as an integer and would not start against any other type.
        assertThat(
            jdbc.queryForObject(
                """SELECT data_type FROM information_schema.columns
                   WHERE table_name = 'exam_sessions' AND column_name = 'correct_count'""",
                String::class.java
            )
        ).isEqualTo("integer")
        listOf(-0.1, 1.1).forEach {
            assertThatThrownBy { jdbc.update("UPDATE question_attempts SET credit = ?", it) }
                .isInstanceOf(DataIntegrityViolationException::class.java)
        }
    }
}
