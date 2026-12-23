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
class HideEarlyReadinessMigrationTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")
    }

    @Test
    fun `V18 zeroes the scores of students who have not unlocked one`() {
        val dataSource = DriverManagerDataSource(postgres.jdbcUrl, postgres.username, postgres.password)
        fun flyway() = Flyway.configure().dataSource(dataSource)
        flyway().target("17").load().migrate()
        val jdbc = JdbcTemplate(dataSource)

        fun student(topicScores: String): UUID {
            val id = UUID.randomUUID()
            jdbc.update("INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'hash')", id, "$id@example.com")
            jdbc.update(
                "INSERT INTO user_stats (user_id, readiness_score, topic_scores) VALUES (?, 70, ?::jsonb)",
                id, topicScores
            )
            return id
        }

        fun topics(care: Any, comfort: Any, integrity: Any, extra: String = "") =
            """{"Management of Care": {"correct": 1.5, "total": $care},
                "Basic Care and Comfort": {"total": $comfort},
                "Psychosocial Integrity": {"total": $integrity}$extra}"""

        val unlocked = student(topics(20, 20, 10))
        val unlockedWithMess = student(topics(20, 20, 10, """, "Physiological Adaptation": "x", "junk": [1]"""))
        val locked = listOf(
            student(topics(20, 20, 9)),
            student(topics(40, 40, 0)),
            student(topics(40, 40, "\"10\"")),
            student("{}"),
            student("""{"Management of Care": 80, "Basic Care and Comfort": [50], "Psychosocial Integrity": null}"""),
            student("""{"Management of Care": {"correct": 60}, "Cardiac": {"total": 90}}"""),
            student("[]")
        )

        flyway().load().migrate()

        fun score(id: UUID) =
            jdbc.queryForObject("SELECT readiness_score FROM user_stats WHERE user_id = ?", Double::class.java, id)

        assertThat(listOf(unlocked, unlockedWithMess).map(::score)).containsOnly(70.0)
        assertThat(locked.map(::score)).containsOnly(0.0)
    }
}
