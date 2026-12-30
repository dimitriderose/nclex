package com.nclex.repository

import com.nclex.ngn.NGNCaseLibrary
import com.nclex.ngn.NGNCaseStudyService
import io.mockk.every
import io.mockk.mockk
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
class PullReportedQuestionsMigrationTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")
    }

    // The migration lists these by hand, so compare it with what the application holds.
    private fun builtInCases() = NGNCaseStudyService(
        mockk(), mockk(), mockk(), mockk(), NGNCaseLibrary(),
        mockk { every { findCaseIds() } returns emptyList() }, mockk(), "", "", ""
    ).getAvailableTemplates().filterNot { it.topic in addedSince }

    /** Cases that did not exist when the migration was written. */
    private val addedSince = setOf("Alcohol Withdrawal", "Tuberculosis", "GI Bleed", "Preeclampsia")

    @Test
    fun `V19 pulls the questions whose reports were marked fixed`() {
        val dataSource = DriverManagerDataSource(postgres.jdbcUrl, postgres.username, postgres.password)
        fun flyway() = Flyway.configure().dataSource(dataSource)
        flyway().target("18").load().migrate()
        val jdbc = JdbcTemplate(dataSource)

        fun question(): UUID {
            val id = UUID.randomUUID()
            jdbc.update(
                """INSERT INTO generated_questions (id, topic, question_type, difficulty, stem, options, correct_answer,
                   rationale, content_hash) VALUES (?, 't', 'mc', 'easy', 'Stem', '[]', '{}', 'r', ?)""",
                id, id.toString()
            )
            return id
        }
        fun report(data: String, status: String = "FIXED") = jdbc.update(
            """INSERT INTO question_reports (question_topic, report_reason, question_data, status)
               VALUES ('t', 'Other', ?::jsonb, ?)""",
            data, status
        )

        val fixed = question()
        report("""{"id": "$fixed", "stem": "Stem"}""")
        report("""{"id": "$fixed", "stem": "Stem"}""")
        jdbc.update("UPDATE question_reports SET reviewed_at = '2026-01-02T00:00:00Z'")
        jdbc.update(
            """UPDATE question_reports SET reviewed_at = '2026-01-01T00:00:00Z'
               WHERE id = (SELECT id FROM question_reports LIMIT 1)"""
        )
        fun caseReport(id: String, title: String, status: String = "FIXED") =
            report("""{"id": "$id", "caseTitle": "$title", "stem": "s"}""", status)
        val cases = builtInCases()
        assertThat(cases).hasSize(8)
        cases.forEach { caseReport("q1", it.title) }
        caseReport("q1", "Not a built-in case")
        // A Claude-written case that happens to share a title.
        caseReport(UUID.randomUUID().toString(), cases.first().title)
        val differentStem = question()
        report("""{"id": "$differentStem", "stem": "Other stem"}""")
        val open = listOf("PENDING", "REVIEWED", "DISMISSED").map { status ->
            question().also { report("""{"id": "$it", "stem": "Stem"}""", status) }
        }
        listOf("""{"id": "not-a-uuid", "stem": "Stem"}""", """{"id": 5}""", """{"id": {"a": 1}}""", "[]", "\"x\"")
            .forEach { report(it) }

        flyway().load().migrate()

        assertThat(jdbc.queryForList("SELECT id FROM generated_questions WHERE pulled_at IS NOT NULL", UUID::class.java))
            .containsExactly(fixed)
        assertThat(open + differentStem).hasSize(4)
        assertThat(jdbc.queryForList("SELECT case_id FROM pulled_case_studies", String::class.java))
            .containsExactlyInAnyOrderElementsOf(cases.map { it.id })
        assertThat(
            jdbc.queryForObject(
                "SELECT pulled_at = '2026-01-01T00:00:00Z' FROM generated_questions WHERE id = ?",
                Boolean::class.java, fixed
            )
        ).isTrue()
    }
}
