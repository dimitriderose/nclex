package com.nclex.audit

import com.nclex.model.AuditLog
import com.sun.net.httpserver.HttpServer
import io.mockk.every
import io.mockk.mockk
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.ObjectProvider
import org.springframework.core.io.buffer.DataBuffer
import org.springframework.mock.web.MockHttpServletRequest
import org.springframework.web.context.request.RequestContextHolder
import org.springframework.web.context.request.ServletRequestAttributes
import org.springframework.web.reactive.function.client.WebClient
import org.springframework.web.reactive.function.client.WebClientRequestException
import org.springframework.web.reactive.function.client.WebClientResponseException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.time.Duration
import java.util.UUID
import java.util.concurrent.TimeoutException

/** What the call's row records for each kind of reply, and that the caller gets the reply as sent. */
class ClaudeCallAuditUsageTest {

    private val rows = mutableListOf<Pair<UUID?, Map<String, Any>>>()
    private var server: HttpServer? = null

    @AfterEach
    fun stop() {
        server?.stop(0)
        RequestContextHolder.resetRequestAttributes()
    }

    private fun serve(status: Int, type: String, body: String): String {
        val started = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            createContext("/") { exchange ->
                exchange.requestBody.readBytes()
                val bytes = body.toByteArray()
                exchange.responseHeaders.add("Content-Type", type)
                exchange.sendResponseHeaders(status, if (bytes.isEmpty()) -1 else bytes.size.toLong())
                exchange.responseBody.use { it.write(bytes) }
            }
            start()
        }
        server = started
        return "http://127.0.0.1:${started.address.port}/v1/messages"
    }

    private fun client(url: String): WebClient {
        val logger: AuditLogger = mockk()
        every { logger.log(any(), any(), any(), any(), any()) } answers {
            @Suppress("UNCHECKED_CAST")
            rows += secondArg<UUID?>() to (arg<Any>(4) as Map<String, Any>)
            AuditLog(eventType = "CLAUDE_CALL")
        }
        val provider: ObjectProvider<AuditLogger> = mockk()
        every { provider.getObject() } returns logger
        val builder = WebClient.builder().codecs { it.defaultCodecs().maxInMemorySize(2 * 1024 * 1024) }
        ClaudeCallAudit(provider, url).customize(builder)
        return builder.build()
    }

    private fun call(url: String): String? =
        client(url).post().uri(url).bodyValue("{}").retrieve().bodyToMono(String::class.java).block()

    @Test
    fun `records the model and tokens, and hands a large reply on unchanged`() {
        val body = """{"model": "claude-sonnet-5-6", "content": [{"type": "text", "text": "${"é".repeat(400_000)}",
            "usage": {"input_tokens": 999}}], "usage": {"input_tokens": 12, "output_tokens": 34,
            "cache_creation_input_tokens": 5, "cache_read_input_tokens": 6, "server_tool_use": {}}}"""
        val url = serve(200, "application/json; charset=utf-8", body)
        val userId = UUID.randomUUID()
        val request = MockHttpServletRequest("POST", "/api/ngn/generate").apply { setAttribute("userId", userId) }
        RequestContextHolder.setRequestAttributes(ServletRequestAttributes(request))

        assertThat(call(url)).isEqualTo(body)

        assertThat(rows).containsExactly(
            userId to mapOf(
                "path" to "/api/ngn/generate", "model" to "claude-sonnet-5-6", "inputTokens" to 12L,
                "outputTokens" to 34L, "cacheWriteTokens" to 5L, "cacheReadTokens" to 6L
            )
        )
    }

    private val failed = mapOf<String, Any>("failed" to true)

    @Test
    fun `an error reply still reaches the caller and is counted once, as failed`() {
        val url = serve(529, "application/json", """{"type": "error"}""")

        assertThatThrownBy { call(url) }
            .isInstanceOfSatisfying(WebClientResponseException::class.java) {
                assertThat(it.statusCode.value()).isEqualTo(529)
                assertThat(it.responseBodyAsString).isEqualTo("""{"type": "error"}""")
            }
        assertThat(rows).containsExactly(null to failed)
    }

    @Test
    fun `a reply that is not JSON, or has no usage, is counted without tokens`() {
        for (body in listOf("<html>oops", """{"model": "m", "usage": null}""", "[1]", "")) {
            server?.stop(0)
            val url = serve(200, "text/html", body)

            assertThat(call(url) ?: "").isEqualTo(body)
        }
        assertThat(rows).hasSize(4).allSatisfy { assertThat(it.second).isEmpty() }
    }

    @Test
    fun `a call that times out is counted once, as failed`() {
        val silent = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
        silent.use {
            val url = "http://127.0.0.1:${it.localPort}/v1/messages"

            assertThatThrownBy {
                client(url).post().uri(url).bodyValue("{}").retrieve().bodyToMono(String::class.java)
                    .timeout(Duration.ofMillis(200)).block()
            }.hasCauseInstanceOf(TimeoutException::class.java)
        }

        // The cancelled call is recorded as it is torn down.
        await { rows.isNotEmpty() }
        assertThat(rows).containsExactly(null to failed)
    }

    private fun await(done: () -> Boolean) {
        repeat(100) { if (!done()) Thread.sleep(20) }
    }

    @Test
    fun `an event stream is passed on as it arrives`() {
        val url = serve(200, "text/event-stream", "data: hello\n\n")

        val parts = client(url).post().uri(url).bodyValue("{}").retrieve()
            .bodyToFlux(DataBuffer::class.java).map { it.toString(Charsets.UTF_8) }.collectList().block()

        assertThat(parts!!.joinToString("")).isEqualTo("data: hello\n\n")
        assertThat(rows).containsExactly(null to emptyMap())
    }

    @Test
    fun `a connection that fails is counted once, as failed`() {
        val url = serve(200, "text/plain", "")
        server!!.stop(0)

        assertThatThrownBy { call(url) }.isInstanceOf(WebClientRequestException::class.java)

        assertThat(rows).containsExactly(null to failed)
    }
}
