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
class PrivacyCleanupMigrationTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")
    }

    @Test
    fun `V35 removes what should no longer be held`() {
        val dataSource = DriverManagerDataSource(postgres.jdbcUrl, postgres.username, postgres.password)
        fun flyway() = Flyway.configure().dataSource(dataSource)
        flyway().target("32").load().migrate()
        val jdbc = JdbcTemplate(dataSource)

        fun audit(type: String, metadata: String): UUID {
            val id = UUID.randomUUID()
            jdbc.update("INSERT INTO audit_log (id, event_type, metadata) VALUES (?, ?, ?::jsonb)", id, type, metadata)
            return id
        }
        val login = audit("USER_LOGIN", """{"email":"a@example.com"}""")
        val exam = audit("EXAM_COMPLETED", """{"totalQuestions":90,"passPrediction":false}""")
        val template = audit("NGN_CASE_GENERATED", """{"topic":"my own words","source":"template"}""")
        val written = audit("NGN_CASE_GENERATED", """{"category":"Physiological Adaptation","source":"LLM"}""")
        // Only the template rows held what a student typed.
        val question = audit("QUESTION_GENERATED", """{"topic":"Pharmacology"}""")
        val edit = audit("ADMIN_USER_EDIT", """{"fieldsChanged":["email"]}""")

        val clientError = audit("CLIENT_ERROR", """{"url":"https://app.example/reset?a=1#token=secret","errorMessage":"x"}""")
        val plainError = audit("CLIENT_ERROR", """{"url":"/dashboard"}""")

        val user = UUID.randomUUID()
        jdbc.update("INSERT INTO users (id, email, password_hash) VALUES (?, 'a@example.com', 'x')", user)
        for ((client, deleted) in listOf("kept" to null, "gone" to "2026-01-01")) {
            jdbc.update(
                """INSERT INTO bookmarks (user_id, content_key, page, label, client_id, deleted_at)
                   VALUES (?, 'book', ?, 'label', ?, ?::timestamptz)""",
                user, if (deleted == null) 1 else 2, client, deleted
            )
            jdbc.update(
                """INSERT INTO highlights (user_id, content_key, client_id, color, text, note, start_xpath,
                       start_offset, end_xpath, end_offset, deleted_at)
                   VALUES (?, 'book', ?, 'yellow', 'text', 'note', '/p[1]', 0, '/p[1]', 4, ?::timestamptz)""",
                user, client, deleted
            )
        }
        jdbc.update(
            """INSERT INTO exam_sessions (user_id, status, total_questions, pass_prediction, confidence_level)
               VALUES (?, 'COMPLETED', 90, true, 0.9)""",
            user
        )

        flyway().load().migrate()

        fun metadata(id: UUID) =
            jdbc.queryForObject("SELECT metadata::text FROM audit_log WHERE id = ?", String::class.java, id)
        assertThat(metadata(login)).isEqualTo("{}")
        assertThat(metadata(exam)).isEqualTo("""{"totalQuestions": 90}""")
        assertThat(metadata(template)).isEqualTo("""{"source": "template"}""")
        assertThat(metadata(written)).contains("Physiological Adaptation", "LLM")
        assertThat(metadata(question)).contains("Pharmacology")
        assertThat(metadata(edit)).contains("email")
        assertThat(metadata(clientError)).contains("\"https://app.example/reset\"").doesNotContain("secret")
        assertThat(metadata(plainError)).isEqualTo("""{"url": "/dashboard"}""")

        fun rows(sql: String) = jdbc.queryForList(sql).map { it.values.toList() }
        assertThat(rows("SELECT client_id, label FROM bookmarks ORDER BY client_id"))
            .containsExactly(listOf("gone", null), listOf("kept", "label"))
        assertThat(rows("SELECT client_id, text, note FROM highlights ORDER BY client_id"))
            .containsExactly(listOf("gone", "", null), listOf("kept", "text", "note"))
        assertThat(
            jdbc.queryForList(
                """SELECT column_name FROM information_schema.columns
                   WHERE table_name = 'exam_sessions' AND column_name IN ('pass_prediction', 'confidence_level')""",
                String::class.java
            )
        ).isEmpty()
        assertThat(jdbc.queryForObject("SELECT total_questions FROM exam_sessions", Int::class.java)).isEqualTo(90)
    }
}
