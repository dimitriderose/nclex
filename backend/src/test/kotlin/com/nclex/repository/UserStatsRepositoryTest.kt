package com.nclex.repository

import com.nclex.model.UserStats
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.util.UUID

@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Testcontainers
class UserStatsRepositoryTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")

        @JvmStatic
        @DynamicPropertySource
        fun registerProperties(registry: DynamicPropertyRegistry) {
            registry.add("spring.datasource.url", postgres::getJdbcUrl)
            registry.add("spring.datasource.username", postgres::getUsername)
            registry.add("spring.datasource.password", postgres::getPassword)
            registry.add("spring.flyway.enabled") { "true" }
            registry.add("spring.jpa.hibernate.ddl-auto") { "validate" }
        }
    }

    @Autowired private lateinit var repository: UserStatsRepository
    @Autowired private lateinit var jdbc: JdbcTemplate

    @Test
    fun `the average readiness leaves out students without a score`() {
        listOf(80.0, 60.0, 0.0).forEach { score ->
            val userId = UUID.randomUUID()
            jdbc.update("INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'hash')", userId, "$userId@example.com")
            repository.saveAndFlush(UserStats(userId = userId, readinessScore = score))
        }

        assertThat(repository.averageReadinessScore()).isEqualTo(70.0)
    }
}
