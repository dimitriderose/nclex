package com.nclex.repository

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.fasterxml.jackson.module.kotlin.readValue
import com.nclex.content.ContentCatalogue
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
class QuestionSourceMigrationTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")
    }

    private val sources = listOf(
        "fda_labels/fda_labels:canagliflozin",
        "FDA_LABELS:  metformin",
        "medlineplus/medlineplus:Falls",
        "rxnorm:insulin glargine",
        "fda_labels:metformin, RxNorm/rxnorm:sitagliptin; medlineplus:Falls",
        "[Source: fda_labels/fda_labels:warfarin]",
        "[source: rxnorm:heparin]; [Source: medlineplus:Falls]",
        "[Source: OpenRN Nursing Skills 2e, 1.1 A][Source: rxnorm:digoxin] [Source: medlineplus:Falls]",
        " fda_labels (warfarin)\n",
        "my_fda_labels_copy",
        "[Source: OpenRN Nursing Pharmacology 3e, 6.7 Cardiac Glycosides]",
        "OpenRN Nursing Pharmacology 3e, 6.7 Cardiac Glycosides",
        "FDA label: warfarin",
        // 255 characters that grow by one when tidied.
        "rxnorm:" + "x".repeat(248),
        null
    )

    private val json = jacksonObjectMapper()

    @Test
    fun `V34 rewrites saved source lines as tidySource does`() {
        val dataSource = DriverManagerDataSource(postgres.jdbcUrl, postgres.username, postgres.password)
        fun flyway() = Flyway.configure().dataSource(dataSource)
        flyway().target("32").load().migrate()
        val jdbc = JdbcTemplate(dataSource)

        val user = UUID.randomUUID()
        jdbc.update("INSERT INTO users (id, email, password_hash) VALUES (?, 'a@b.c', 'h')", user)
        val questions = sources.map { source ->
            val id = UUID.randomUUID()
            jdbc.update(
                """INSERT INTO generated_questions (id, topic, question_type, difficulty, stem, options, correct_answer,
                   rationale, content_hash, source)
                   VALUES (?, 't', 'mc', 'easy', 's', '[]', '{}', 'r', ?, ?)""",
                id, id.toString(), source
            )
            id to source
        }
        fun content(source: String?) = buildMap {
            put("stem", "fda_labels:warfarin")
            if (source != null) put("source", source)
        }
        val flags = sources.flatMap { source -> listOf("GUESSED", "FLASHCARD").map { it to source } }
            .map { (category, source) ->
                val id = UUID.randomUUID()
                jdbc.update(
                    "INSERT INTO flagged_questions (id, user_id, topic, question, category) VALUES (?, ?, 't', ?::jsonb, ?)",
                    id, user, json.writeValueAsString(content(source)), category
                )
                id to source
            }

        flyway().load().migrate()

        for ((id, source) in questions) {
            val saved = jdbc.queryForList("SELECT source FROM generated_questions WHERE id = ?", String::class.java, id)
            assertThat(saved.single()).describedAs(source).isEqualTo(source?.let(ContentCatalogue::tidySource)?.take(255))
        }
        for ((id, source) in flags) {
            val saved = jdbc.queryForObject("SELECT question::text FROM flagged_questions WHERE id = ?", String::class.java, id)!!
            assertThat(json.readValue<Map<String, String>>(saved)).describedAs(source)
                .isEqualTo(content(source?.let(ContentCatalogue::tidySource)))
        }
    }
}
