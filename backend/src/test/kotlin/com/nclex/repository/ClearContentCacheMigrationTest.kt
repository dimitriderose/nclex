package com.nclex.repository

import org.assertj.core.api.Assertions.assertThat
import org.flywaydb.core.Flyway
import org.junit.jupiter.api.Test
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.jdbc.datasource.DriverManagerDataSource
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers

@Testcontainers
class ClearContentCacheMigrationTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")
    }

    @Test
    fun `V19 removes everything students wrote to the content cache`() {
        val dataSource = DriverManagerDataSource(postgres.jdbcUrl, postgres.username, postgres.password)
        fun flyway() = Flyway.configure().dataSource(dataSource)
        flyway().target("18").load().migrate()
        val jdbc = JdbcTemplate(dataSource)
        jdbc.update(
            "INSERT INTO content_cache (content_key, source, data, expires_at) " +
                "VALUES ('fda_labels:warfarin', 'fda_labels', '{}', now() + interval '1 day'), " +
                "('anything', 'student', '{}', now() - interval '1 day')"
        )

        flyway().load().migrate()

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM content_cache", Int::class.java)).isZero()
    }
}
