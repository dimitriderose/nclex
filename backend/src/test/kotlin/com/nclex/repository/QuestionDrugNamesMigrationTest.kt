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
class QuestionDrugNamesMigrationTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")
    }

    private data class Row(val drug: String?, val source: String?)

    // Each saved row, and what V36 should leave.
    private val drugs = listOf(
        "doxorubicin hydrochloride injection" to "doxorubicin",
        "doxycycline hyclate" to "doxycycline",
        "methylergonovine maleate" to "methylergonovine",
        "metoprolol tartrate" to "metoprolol",
        "mycophenolate mofetil" to "mycophenolate",
        "potassium chloride extended-release tablets" to "potassium chloride",
        "tacrolimus extended-release capsules" to "tacrolimus"
    ).map { (old, new) -> Row(old, null) to Row(new, null) } + listOf(
        Row(null, "FDA drug label: Captopril, Warnings") to Row("captopril", "FDA drug label: Captopril, Warnings"),
        Row(null, "FDA drug label: captopril") to Row("captopril", "FDA drug label: captopril"),
        Row("metoprolol", null) to Row("metoprolol", null),
        Row("amoxicillin-clavulanate", null) to Row("amoxicillin-clavulanate", null),
        Row("andexanet alfa", null) to Row("andexanet alfa", null),
        Row(null, null) to Row(null, null),
        Row(null, "OpenRN Nursing Pharmacology 3e, 6.7 Cardiac Glycosides") to
            Row(null, "OpenRN Nursing Pharmacology 3e, 6.7 Cardiac Glycosides")
    )

    private val repeated = listOf(
        "FDA label: mannitol (FDA label: mannitol)" to "FDA label: mannitol",
        "FDA drug label: Adenosine Injection (FDA label: adenosine), Dosage and Administration" to
            "FDA drug label: Adenosine Injection, Dosage and Administration",
        "FDA label: Metoprolol tartrate (FDA label: metoprolol), Drug Interactions 7.3, Contraindications, and Warnings 5.1" to
            "FDA label: Metoprolol tartrate, Drug Interactions 7.3, Contraindications, and Warnings 5.1",
        "FDA label: methylergonovine maleate (FDA label: methylergonovine)" to "FDA label: methylergonovine maleate",
        "FDA label: Tacrolimus extended-release capsules (FDA label: tacrolimus)" to
            "FDA label: Tacrolimus extended-release capsules"
    )

    private val kept = listOf(
        "FDA label: quetiapine (Dosage and Administration; Drug Interactions)",
        "FDA Drug Label: Captopril (Warnings: Intestinal Angioedema; Dosage and Administration)",
        "OpenRN Nursing Pharmacology 3e, 3.13 Tetracyclines (FDA label: doxycycline)",
        "FDA label: warfarin (FDA label: heparin)",
        "FDA label: warfarin, OpenRN Nursing Pharmacology 3e (FDA label: heparin)",
        "FDA label: warfarin; OpenRN Nursing Pharmacology 3e (FDA label: heparin)",
        null
    )

    private val sources = repeated + kept.map { it to it }

    private val json = jacksonObjectMapper()

    @Test
    fun `V36 matches drugs to the catalogue and drops repeated labels`() {
        val dataSource = DriverManagerDataSource(postgres.jdbcUrl, postgres.username, postgres.password)
        fun flyway() = Flyway.configure().dataSource(dataSource)
        flyway().target("35").load().migrate()
        val jdbc = JdbcTemplate(dataSource)

        val user = UUID.randomUUID()
        jdbc.update("INSERT INTO users (id, email, password_hash) VALUES (?, 'a@b.c', 'h')", user)
        // The captopril citation among the sources has no drug yet, so it gets one.
        val rows = drugs + sources.map { (old, new) ->
            val drug = "captopril".takeIf { new?.startsWith("FDA Drug Label: Captopril") == true }
            Row(null, old) to Row(drug, new)
        }
        val questions = rows.map { (old, new) ->
            val id = UUID.randomUUID()
            jdbc.update(
                """INSERT INTO generated_questions (id, topic, question_type, difficulty, stem, options, correct_answer,
                   rationale, content_hash, drug, source)
                   VALUES (?, 't', 'mc', 'easy', 's', '[]', '{}', 'r', ?, ?, ?)""",
                id, id.toString(), old.drug, old.source
            )
            id to new
        }
        fun content(source: String?) = buildMap {
            put("stem", "FDA label: mannitol (FDA label: mannitol)")
            if (source != null) put("source", source)
        }
        val flags = sources.flatMap { source -> listOf("GUESSED", "FLASHCARD").map { it to source } }
            .map { (category, source) ->
                val id = UUID.randomUUID()
                jdbc.update(
                    "INSERT INTO flagged_questions (id, user_id, topic, question, category) VALUES (?, ?, 't', ?::jsonb, ?)",
                    id, user, json.writeValueAsString(content(source.first)), category
                )
                id to source.second
            }

        flyway().target("36").load().migrate()

        for ((id, expected) in questions) {
            val saved = jdbc.queryForObject("SELECT drug, source FROM generated_questions WHERE id = ?", { rs, _ ->
                Row(rs.getString("drug"), rs.getString("source"))
            }, id)
            assertThat(saved).isEqualTo(expected)
        }
        for ((id, source) in flags) {
            val saved = jdbc.queryForObject("SELECT question::text FROM flagged_questions WHERE id = ?", String::class.java, id)!!
            assertThat(json.readValue<Map<String, String>>(saved)).isEqualTo(content(source))
        }
        // andexanet alfa was dropped from the app on purpose.
        assertThat(ContentCatalogue.DRUGS)
            .containsAll(drugs.mapNotNull { it.second.drug }.filter { it != "andexanet alfa" })
    }
}
