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
class PrivacyNoticeMigrationTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")
    }

    @Test
    fun `V37 leaves existing accounts having closed nothing`() {
        val dataSource = DriverManagerDataSource(postgres.jdbcUrl, postgres.username, postgres.password)
        fun flyway() = Flyway.configure().dataSource(dataSource)
        flyway().target("36").load().migrate()
        val jdbc = JdbcTemplate(dataSource)
        val user = UUID.randomUUID()
        jdbc.update("INSERT INTO users (id, email, password_hash) VALUES (?, 'a@example.com', 'x')", user)

        flyway().load().migrate()

        assertThat(
            jdbc.queryForObject("SELECT privacy_notice_date::text FROM users WHERE id = ?", String::class.java, user)
        ).isNull()
    }
}
