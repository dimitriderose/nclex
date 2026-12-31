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
class QuestionDrugMigrationTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")
    }

    @Test
    fun `V32 fills in the drug from the source line`() {
        val dataSource = DriverManagerDataSource(postgres.jdbcUrl, postgres.username, postgres.password)
        fun flyway() = Flyway.configure().dataSource(dataSource)
        flyway().target("31").load().migrate()
        val jdbc = JdbcTemplate(dataSource)

        val expected = mapOf(
            "fda_labels/fda_labels:canagliflozin" to "canagliflozin",
            "rxnorm/rxnorm:insulin glargine" to "insulin glargine",
            "FDA label: Canagliflozin" to "canagliflozin",
            "FDA LABEL: metformin (Warnings)" to "metformin",
            "fda_labels:metformin, rxnorm:sitagliptin" to "metformin",
            "[Source: fda_labels/fda_labels:piperacillin-tazobactam]" to "piperacillin-tazobactam",
            "fda_labels:sacubitril/valsartan" to "sacubitril/valsartan",
            "FDA label: Rho(D) immune globulin." to "rho(d) immune globulin",
            "rxnorm:warfarin | OpenRN" to "warfarin",
            "OpenRN Nursing Pharmacology 3e, 9.4 Antidiabetics" to null,
            "FDA label: " to null,
            null to null
        )
        val ids = expected.keys.associateWith { source ->
            val id = UUID.randomUUID()
            jdbc.update(
                """INSERT INTO generated_questions (id, topic, question_type, difficulty, stem, options, correct_answer,
                   rationale, content_hash, source)
                   VALUES (?, 't', 'mc', 'easy', 's', '[]', '{}', 'r', ?, ?)""",
                id, id.toString(), source
            )
            id
        }

        flyway().target("32").load().migrate()

        val found = ids.mapValues { (_, id) ->
            jdbc.queryForList("SELECT drug FROM generated_questions WHERE id = ?", String::class.java, id).single()
        }
        assertThat(found).isEqualTo(expected)
    }
}
