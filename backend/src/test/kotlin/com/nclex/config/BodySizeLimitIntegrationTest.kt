package com.nclex.config

import com.fasterxml.jackson.databind.ObjectMapper
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.http.MediaType
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.post
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.util.UUID

/** Body limits through the real filters, security chain and PostgreSQL. */
@SpringBootTest(properties = ["nclex.account-deletion.cron=-"])
@AutoConfigureMockMvc
@Testcontainers
class BodySizeLimitIntegrationTest {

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
        }
    }

    @Autowired private lateinit var mvc: MockMvc
    @Autowired private lateinit var jdbc: JdbcTemplate
    @Autowired private lateinit var json: ObjectMapper

    private fun post(url: String, body: Map<String, Any>) = mvc.post(url) {
        header("X-Real-IP", "10.2.0.1")
        contentType = MediaType.APPLICATION_JSON
        content = json.writeValueAsString(body)
    }

    @Test
    fun `an oversized passkey sign-in is refused unaudited, and a normal login still works`() {
        val credentials = mapOf("email" to "${UUID.randomUUID()}@example.com", "password" to "password123")
        post("/api/auth/register", credentials + ("ageConfirmed" to true)).andExpect { status { isOk() } }
        fun auditRows() = jdbc.queryForObject("SELECT count(*) FROM audit_log", Int::class.java)
        val before = auditRows()

        post("/api/auth/passkey/login", mapOf("ceremonyId" to "x", "credential" to "a".repeat(20_000))).andExpect {
            status { isPayloadTooLarge() }
            jsonPath("$.error") { value("PayloadTooLarge") }
            jsonPath("$.requestId") { isNotEmpty() }
        }
        assertThat(auditRows()).isEqualTo(before)

        post("/api/auth/login", credentials).andExpect { status { isOk() } }
    }
}
