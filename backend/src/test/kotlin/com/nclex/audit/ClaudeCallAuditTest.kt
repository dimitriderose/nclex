package com.nclex.audit

import com.nclex.repository.AuditLogRepository
import com.sun.net.httpserver.HttpServer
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
import org.springframework.web.context.request.RequestContextHolder
import org.springframework.web.reactive.function.client.WebClient
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.net.InetSocketAddress
import java.util.UUID

/** The call counter on the application's own WebClient.Builder, against a stand-in for Claude. */
@SpringBootTest(
    properties = [
        "nclex.account-deletion.cron=-", "nclex.snapshot.cron=-", "nclex.answer-check.batch-size=0",
        "nclex.claude.api-key=test-key"
    ]
)
@AutoConfigureMockMvc
@Testcontainers
class ClaudeCallAuditTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")

        private val claude = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            createContext("/") { exchange ->
                exchange.requestBody.readBytes()
                // The smallest case that is accepted, so that its safety review follows.
                val body = """{"model": "claude-test", "usage": {"input_tokens": 3, "output_tokens": 4},
                    "content": [{"type": "text", "text": "{\"tabs\": [{}], \"questions\": [{\"data\": {}}]}"}]}"""
                    .toByteArray()
                exchange.responseHeaders.add("Content-Type", "application/json")
                exchange.sendResponseHeaders(200, body.size.toLong())
                exchange.responseBody.use { it.write(body) }
            }
            start()
        }

        private val url get() = "http://127.0.0.1:${claude.address.port}"

        @JvmStatic
        @DynamicPropertySource
        fun registerProperties(registry: DynamicPropertyRegistry) {
            registry.add("spring.datasource.url", postgres::getJdbcUrl)
            registry.add("spring.datasource.username", postgres::getUsername)
            registry.add("spring.datasource.password", postgres::getPassword)
            registry.add("nclex.claude.api-url") { "$url/v1/messages" }
        }
    }

    @Autowired private lateinit var builder: WebClient.Builder
    @Autowired private lateinit var mvc: MockMvc
    @Autowired private lateinit var jdbc: JdbcTemplate
    @Autowired private lateinit var logs: AuditLogRepository

    private fun calls() = logs.findByEventTypeOrderByCreatedAtDesc("CLAUDE_CALL")

    private fun send(uri: String) {
        builder.build().post().uri(uri).bodyValue("{}").retrieve().bodyToMono(String::class.java).block()
    }

    @Test
    fun `counts each request to Claude and nothing else`() {
        val before = calls().size
        // The test framework binds a mock request to this thread; a scheduled job has none.
        RequestContextHolder.resetRequestAttributes()

        send("$url/v1/messages")
        send("$url/v1/messages")
        send("$url/elsewhere")

        val added = calls().take(calls().size - before)
        assertThat(added).hasSize(2)
        assertThat(added).allSatisfy {
            assertThat(it.userId).isNull()
            assertThat(it.metadata.keys)
                .containsExactlyInAnyOrder("model", "inputTokens", "outputTokens")
        }
    }

    @Test
    fun `names the student and path of the request that caused the call`() {
        val email = "${UUID.randomUUID()}@example.com"
        val cookies = mvc.post("/api/auth/register") {
            contentType = MediaType.APPLICATION_JSON
            content = """{"email": "$email", "password": "password123", "ageConfirmed": true}"""
        }.andReturn().response.cookies
        val userId = jdbc.queryForObject("SELECT id FROM users WHERE email = ?", UUID::class.java, email)
        val before = calls().size

        mvc.post("/api/ngn/generate") {
            contentType = MediaType.APPLICATION_JSON
            content = """{"topic": "sepsis"}"""
            cookie(*cookies)
        }.andExpect { status { isOk() } }

        val added = calls().take(calls().size - before)
        // The case itself and its safety review.
        assertThat(added).hasSize(2)
        assertThat(added).allSatisfy {
            assertThat(it.userId).isEqualTo(userId)
            assertThat(it.metadata).isEqualTo(
                mapOf("path" to "/api/ngn/generate", "model" to "claude-test", "inputTokens" to 3, "outputTokens" to 4)
            )
        }
    }
}
