package com.nclex.repository

import com.nclex.flashcard.hashRationale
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
class PullAndexanetQuestionsMigrationTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")
    }

    @Test
    fun `V31 pulls the questions that mention andexanet`() {
        val dataSource = DriverManagerDataSource(postgres.jdbcUrl, postgres.username, postgres.password)
        fun flyway() = Flyway.configure().dataSource(dataSource)
        flyway().target("30").load().migrate()
        val jdbc = JdbcTemplate(dataSource)

        fun question(stem: String = "Stem", option: String = "Option", rationale: String = "Why"): UUID {
            val id = UUID.randomUUID()
            jdbc.update(
                """INSERT INTO generated_questions (id, topic, question_type, difficulty, stem, options, correct_answer,
                   rationale, content_hash)
                   VALUES (?, 't', 'mc', 'easy', ?, jsonb_build_array(jsonb_build_object('id', 'A', 'text', ?::text)),
                   '{}', ?, ?)""",
                id, stem, option, rationale, id.toString()
            )
            return id
        }
        val rationale = "  Andexanet\u00a0alfa\n\treverses\u202fapixaban.\u00a0 "
        val inStem = question(stem = "A client is prescribed ANDEXXA.")
        val inOption = question(option = "andexanet alfa")
        val inRationale = question(rationale = rationale)
        question(stem = "A client takes apixaban.")
        val earlier = question(stem = "Andexxa", rationale = "Pulled before")
        jdbc.update("UPDATE generated_questions SET pulled_at = '2026-01-01T00:00:00Z' WHERE id = ?", earlier)

        flyway().load().migrate()

        fun ids(where: String) =
            jdbc.queryForList("SELECT id FROM generated_questions WHERE $where", UUID::class.java)
        assertThat(ids("pulled_at > '2026-01-01T00:00:00Z'")).containsExactlyInAnyOrder(inStem, inOption, inRationale)
        assertThat(ids("pulled_at = '2026-01-01T00:00:00Z'")).containsExactly(earlier)
        assertThat(jdbc.queryForList("SELECT rationale_hash FROM withdrawn_rationales", String::class.java))
            .containsExactlyInAnyOrder(hashRationale(rationale), hashRationale("Why"))
    }
}
