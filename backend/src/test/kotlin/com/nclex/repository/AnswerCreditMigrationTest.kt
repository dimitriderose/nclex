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
    fun `V39 gives old answers the credit of their mark and lets exam totals hold parts`() {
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
        jdbc.update("INSERT INTO exam_sessions (user_id, total_questions, correct_count) VALUES (?, 4, 3)", user)

        flyway().target("39").load().migrate()

        assertThat(jdbc.queryForList("SELECT credit FROM question_attempts ORDER BY correct", Double::class.java))
            .containsExactly(0.0, 1.0)
        fun count() = jdbc.queryForObject("SELECT correct_count FROM exam_sessions", Double::class.java)
        assertThat(count()).isEqualTo(3.0)
        jdbc.update("UPDATE exam_sessions SET correct_count = 2.5")
        assertThat(count()).isEqualTo(2.5)
        listOf(-0.1, 1.1).forEach {
            assertThatThrownBy { jdbc.update("UPDATE question_attempts SET credit = ?", it) }
                .isInstanceOf(DataIntegrityViolationException::class.java)
        }
    }
}
