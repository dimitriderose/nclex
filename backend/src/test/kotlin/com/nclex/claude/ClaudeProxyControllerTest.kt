package com.nclex.claude

import org.springframework.web.reactive.function.client.WebClientResponseException
import org.springframework.web.reactive.function.client.WebClientRequestException
import org.springframework.http.HttpMethod
import org.springframework.http.HttpHeaders
import java.net.URI
import java.io.IOException
import com.nclex.audit.AuditLogger
import com.nclex.config.RateLimitService
import com.nclex.exception.ExternalServiceException
import com.nclex.exception.RateLimitException
import com.nclex.exception.UnauthorizedException
import com.nclex.exception.ValidationException
import com.nclex.model.AuditLog
import io.mockk.*
import jakarta.servlet.http.HttpServletRequest
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Nested
import org.junit.jupiter.api.Test
import org.springframework.core.ParameterizedTypeReference
import org.springframework.web.reactive.function.client.WebClient
import reactor.core.publisher.Mono
import java.util.*

class ClaudeProxyControllerTest {

    private val rateLimitService: RateLimitService = mockk()
    private val auditLogger: AuditLogger = mockk()
    private val httpRequest: HttpServletRequest = mockk()
    private val userId = UUID.randomUUID()

    private lateinit var controller: ClaudeProxyController

    @BeforeEach
    fun setUp() {
        every { auditLogger.log(any(), any(), any(), any(), any()) } returns AuditLog(eventType = "test")
        controller = ClaudeProxyController(
            rateLimitService = rateLimitService,
            auditLogger = auditLogger,
            apiKey = "test-key",
            apiUrl = "https://api.anthropic.com/v1/messages",
            model = "claude-sonnet-5-6",
            maxTokens = 4096
        )
    }

    // ── no userId ───────────────────────────────────────────────────

    @Nested
    inner class NoUserId {

        @Test
        fun `null userId throws UnauthorizedException`() {
            every { httpRequest.getAttribute("userId") } returns null

            val request = ClaudeRequest(listOf(ClaudeMessage("user", "hello")))
            assertThatThrownBy { controller.chat(request, httpRequest) }
                .isInstanceOf(UnauthorizedException::class.java)
        }

        @Test
        fun `wrong type userId throws UnauthorizedException`() {
            every { httpRequest.getAttribute("userId") } returns "string-not-uuid"

            val request = ClaudeRequest(listOf(ClaudeMessage("user", "hello")))
            assertThatThrownBy { controller.chat(request, httpRequest) }
                .isInstanceOf(UnauthorizedException::class.java)
        }
    }

    // ── rate limit ──────────────────────────────────────────────────

    @Nested
    inner class RateLimit {

        @Test
        fun `rate limit exceeded throws RateLimitException`() {
            every { httpRequest.getAttribute("userId") } returns userId
            every { rateLimitService.tryConsumeClaude(userId.toString()) } returns false

            val request = ClaudeRequest(listOf(ClaudeMessage("user", "hello")))
            assertThatThrownBy { controller.chat(request, httpRequest) }
                .isInstanceOf(RateLimitException::class.java)
                .hasMessageContaining("rate limit exceeded")
        }
    }

    // ── total length ────────────────────────────────────────────────

    @Nested
    inner class TotalLength {

        @Test
        fun `messages over 40000 characters together are refused before the limit is used`() {
            every { httpRequest.getAttribute("userId") } returns userId

            val request = ClaudeRequest(listOf(
                ClaudeMessage("user", "a".repeat(20_000)),
                ClaudeMessage("user", "a".repeat(20_001))
            ))
            assertThatThrownBy { controller.chat(request, httpRequest) }
                .isInstanceOf(ValidationException::class.java)
                .hasMessage("Messages are too long")
            verify(exactly = 0) { rateLimitService.tryConsumeClaude(any()) }
        }

        @Test
        fun `exactly 40000 characters pass the length check`() {
            every { httpRequest.getAttribute("userId") } returns userId
            every { rateLimitService.tryConsumeClaude(userId.toString()) } returns false

            val request = ClaudeRequest(listOf(ClaudeMessage("user", "a".repeat(40_000))))
            assertThatThrownBy { controller.chat(request, httpRequest) }
                .isInstanceOf(RateLimitException::class.java)
        }
    }

    // ── invalid role ────────────────────────────────────────────────

    @Nested
    inner class InvalidRole {

        @Test
        fun `system role throws ValidationException`() {
            every { httpRequest.getAttribute("userId") } returns userId
            every { rateLimitService.tryConsumeClaude(userId.toString()) } returns true

            val request = ClaudeRequest(listOf(ClaudeMessage("system", "prompt")))
            assertThatThrownBy { controller.chat(request, httpRequest) }
                .isInstanceOf(ValidationException::class.java)
                .hasMessageContaining("Invalid message role")
        }

        @Test
        fun `unknown role throws ValidationException`() {
            every { httpRequest.getAttribute("userId") } returns userId
            every { rateLimitService.tryConsumeClaude(userId.toString()) } returns true

            val request = ClaudeRequest(listOf(ClaudeMessage("tool", "content")))
            assertThatThrownBy { controller.chat(request, httpRequest) }
                .isInstanceOf(ValidationException::class.java)
                .hasMessageContaining("Invalid message role")
        }
    }

    // ── trailing assistant message ──────────────────────────────────

    @Nested
    inner class TrailingAssistantMessage {

        @Test
        fun `conversation ending with an assistant message is rejected`() {
            every { httpRequest.getAttribute("userId") } returns userId
            every { rateLimitService.tryConsumeClaude(userId.toString()) } returns true

            val request = ClaudeRequest(listOf(
                ClaudeMessage("user", "hello"),
                ClaudeMessage("assistant", "hi there")
            ))
            assertThatThrownBy { controller.chat(request, httpRequest) }
                .isInstanceOf(ValidationException::class.java)
                .hasMessageContaining("Last message must be from the user")
        }
    }

    // ── successful chat ─────────────────────────────────────────────

    @Nested
    inner class SuccessfulChat {

        @Test
        fun `valid user and assistant roles pass validation`() {
            every { httpRequest.getAttribute("userId") } returns userId
            every { rateLimitService.tryConsumeClaude(userId.toString()) } returns true

            val request = ClaudeRequest(listOf(
                ClaudeMessage("user", "hello"),
                ClaudeMessage("assistant", "hi there"),
                ClaudeMessage("user", "another question")
            ))

            // Will fail at WebClient call since no real API, but should NOT be auth/rate-limit/validation
            try {
                controller.chat(request, httpRequest)
            } catch (e: Exception) {
                assertThat(e).isNotInstanceOf(UnauthorizedException::class.java)
                assertThat(e).isNotInstanceOf(RateLimitException::class.java)
                assertThat(e).isNotInstanceOf(ValidationException::class.java)
                // Should be ExternalServiceException from the WebClient call
                assertThat(e).isInstanceOf(ExternalServiceException::class.java)
            }
        }

        @Test
        fun `single user message passes validation`() {
            every { httpRequest.getAttribute("userId") } returns userId
            every { rateLimitService.tryConsumeClaude(userId.toString()) } returns true

            val request = ClaudeRequest(listOf(ClaudeMessage("user", "What is hypertension?")))

            // Will fail at WebClient but proves validation pipeline works
            assertThatThrownBy { controller.chat(request, httpRequest) }
                .isInstanceOf(ExternalServiceException::class.java)
        }
    }

    // ── WebClient exception handling ────────────────────────────────

    @Nested
    inner class WebClientExceptions {

        @Test
        fun `ExternalServiceException from WebClient is rethrown`() {
            every { httpRequest.getAttribute("userId") } returns userId
            every { rateLimitService.tryConsumeClaude(userId.toString()) } returns true

            val request = ClaudeRequest(listOf(ClaudeMessage("user", "hello")))

            // The WebClient call in the real controller will throw ExternalServiceException
            // when it encounters a connection error (wrapped in the catch block)
            assertThatThrownBy { controller.chat(request, httpRequest) }
                .isInstanceOf(ExternalServiceException::class.java)
                .hasMessageContaining("Failed to communicate with Claude API")
        }
    }

    // ── successful chat with mocked WebClient ──────────────────────

    @Nested
    inner class SuccessfulChatWithMockedWebClient {

        @Test
        fun `successful API call returns response and logs audit`() {
            every { httpRequest.getAttribute("userId") } returns userId
            every { rateLimitService.tryConsumeClaude(userId.toString()) } returns true

            val mockResponse = mapOf<String, Any>(
                "id" to "msg_123",
                "content" to listOf(mapOf("type" to "text", "text" to "Hello!")),
                "model" to "claude-sonnet-5-6-served",
                "usage" to mapOf("input_tokens" to 7, "output_tokens" to 9),
                "role" to "assistant"
            )

            // Create controller with a mocked WebClient using reflection
            val webClientField = ClaudeProxyController::class.java.getDeclaredField("webClient")
            webClientField.isAccessible = true

            val mockWebClient = mockk<WebClient>()
            val mockRequestBodyUriSpec = mockk<WebClient.RequestBodyUriSpec>()
            val mockRequestBodySpec = mockk<WebClient.RequestBodySpec>()
            val mockResponseSpec = mockk<WebClient.ResponseSpec>()
            val mockMono = mockk<Mono<Map<String, Any>>>()

            every { mockWebClient.post() } returns mockRequestBodyUriSpec
            every { mockRequestBodyUriSpec.bodyValue(any()) } returns mockRequestBodySpec
            every { mockRequestBodySpec.retrieve() } returns mockResponseSpec
            every { mockResponseSpec.bodyToMono(any<ParameterizedTypeReference<Map<String, Any>>>()) } returns mockMono
            every { mockMono.block() } returns mockResponse

            webClientField.set(controller, mockWebClient)

            val request = ClaudeRequest(listOf(ClaudeMessage("user", "hello")))
            val result = controller.chat(request, httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body).isNotNull
            assertThat(result.body!!["id"]).isEqualTo("msg_123")

            verify {
                auditLogger.log(
                    eq("CLAUDE_CHAT"),
                    eq(userId),
                    any(),
                    any(),
                    match<Map<String, Any>> {
                        it["messageCount"] == 1 && it["model"] == "claude-sonnet-5-6-served" &&
                            it["inputTokens"] == 7L && it["outputTokens"] == 9L
                    }
                )
            }
        }

        @Test
        fun `null response from API throws ExternalServiceException`() {
            every { httpRequest.getAttribute("userId") } returns userId
            every { rateLimitService.tryConsumeClaude(userId.toString()) } returns true

            val webClientField = ClaudeProxyController::class.java.getDeclaredField("webClient")
            webClientField.isAccessible = true

            val mockWebClient = mockk<WebClient>()
            val mockRequestBodyUriSpec = mockk<WebClient.RequestBodyUriSpec>()
            val mockRequestBodySpec = mockk<WebClient.RequestBodySpec>()
            val mockResponseSpec = mockk<WebClient.ResponseSpec>()
            val mockMono = mockk<Mono<Map<String, Any>>>()

            every { mockWebClient.post() } returns mockRequestBodyUriSpec
            every { mockRequestBodyUriSpec.bodyValue(any()) } returns mockRequestBodySpec
            every { mockRequestBodySpec.retrieve() } returns mockResponseSpec
            every { mockResponseSpec.bodyToMono(any<ParameterizedTypeReference<Map<String, Any>>>()) } returns mockMono
            every { mockMono.block() } returns null

            webClientField.set(controller, mockWebClient)

            val request = ClaudeRequest(listOf(ClaudeMessage("user", "hello")))
            assertThatThrownBy { controller.chat(request, httpRequest) }
                .isInstanceOf(ExternalServiceException::class.java)
                .hasMessageContaining("Empty response from Claude API")
        }

        @Test
        fun `a refused reply is an error, not a blank success`() {
            every { httpRequest.getAttribute("userId") } returns userId
            every { rateLimitService.tryConsumeClaude(userId.toString()) } returns true

            val webClientField = ClaudeProxyController::class.java.getDeclaredField("webClient")
            webClientField.isAccessible = true

            val mockWebClient = mockk<WebClient>()
            val mockRequestBodyUriSpec = mockk<WebClient.RequestBodyUriSpec>()
            val mockRequestBodySpec = mockk<WebClient.RequestBodySpec>()
            val mockResponseSpec = mockk<WebClient.ResponseSpec>()
            val mockMono = mockk<Mono<Map<String, Any>>>()

            every { mockWebClient.post() } returns mockRequestBodyUriSpec
            every { mockRequestBodyUriSpec.bodyValue(any()) } returns mockRequestBodySpec
            every { mockRequestBodySpec.retrieve() } returns mockResponseSpec
            every { mockResponseSpec.bodyToMono(any<ParameterizedTypeReference<Map<String, Any>>>()) } returns mockMono
            every { mockMono.block() } returns mapOf("stop_reason" to "refusal", "content" to emptyList<Any>())

            webClientField.set(controller, mockWebClient)

            val request = ClaudeRequest(listOf(ClaudeMessage("user", "hello")))
            assertThatThrownBy { controller.chat(request, httpRequest) }
                .isInstanceOf(ExternalServiceException::class.java)
                .hasMessageContaining("declined")
        }

        @Test
        fun `ExternalServiceException thrown from block is rethrown directly`() {
            every { httpRequest.getAttribute("userId") } returns userId
            every { rateLimitService.tryConsumeClaude(userId.toString()) } returns true

            val webClientField = ClaudeProxyController::class.java.getDeclaredField("webClient")
            webClientField.isAccessible = true

            val mockWebClient = mockk<WebClient>()
            val mockRequestBodyUriSpec = mockk<WebClient.RequestBodyUriSpec>()
            val mockRequestBodySpec = mockk<WebClient.RequestBodySpec>()
            val mockResponseSpec = mockk<WebClient.ResponseSpec>()
            val mockMono = mockk<Mono<Map<String, Any>>>()

            every { mockWebClient.post() } returns mockRequestBodyUriSpec
            every { mockRequestBodyUriSpec.bodyValue(any()) } returns mockRequestBodySpec
            every { mockRequestBodySpec.retrieve() } returns mockResponseSpec
            every { mockResponseSpec.bodyToMono(any<ParameterizedTypeReference<Map<String, Any>>>()) } returns mockMono
            every { mockMono.block() } throws ExternalServiceException("Upstream error")

            webClientField.set(controller, mockWebClient)

            val request = ClaudeRequest(listOf(ClaudeMessage("user", "hello")))
            assertThatThrownBy { controller.chat(request, httpRequest) }
                .isInstanceOf(ExternalServiceException::class.java)
                .hasMessageContaining("Upstream error")
        }

        @Test
        fun `an error status or no connection is logged as failed, without tokens`() {
            every { httpRequest.getAttribute("userId") } returns userId
            every { rateLimitService.tryConsumeClaude(userId.toString()) } returns true
            val errors = listOf(
                WebClientResponseException.create(529, "Overloaded", HttpHeaders(), ByteArray(0), null),
                WebClientRequestException(IOException("refused"), HttpMethod.POST, URI("http://claude.invalid"), HttpHeaders())
            )
            val webClientField = ClaudeProxyController::class.java.getDeclaredField("webClient")
            webClientField.isAccessible = true

            errors.forEach { error ->
                val mockWebClient = mockk<WebClient>()
                every { mockWebClient.post() } throws error
                webClientField.set(controller, mockWebClient)

                assertThatThrownBy { controller.chat(ClaudeRequest(listOf(ClaudeMessage("user", "hello"))), httpRequest) }
                    .isInstanceOf(ExternalServiceException::class.java)
            }

            verify(exactly = 2) {
                auditLogger.log(
                    eq("CLAUDE_CHAT"),
                    eq(userId),
                    any(),
                    any(),
                    match<Map<String, Any>> { it["failed"] == true && "inputTokens" !in it }
                )
            }
        }
    }
}
