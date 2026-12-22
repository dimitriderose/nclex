package com.nclex.flashcard

import com.nclex.exception.ExternalServiceException
import com.nclex.exception.ValidationException
import io.mockk.*
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import org.springframework.web.reactive.function.client.WebClient
import reactor.core.publisher.Mono
import java.time.Duration

class FlashcardGeneratorTest {

    private val webClientBuilder: WebClient.Builder = mockk()
    private val webClient: WebClient = mockk()
    private val requestBodyUriSpec: WebClient.RequestBodyUriSpec = mockk()
    private val requestBodySpec: WebClient.RequestBodySpec = mockk()
    private val requestHeadersSpec: WebClient.RequestHeadersSpec<*> = mockk()
    private val responseSpec: WebClient.ResponseSpec = mockk()
    private val requestBody = slot<Any>()

    private val generator = FlashcardGenerator(webClientBuilder, "test-key", "https://api.test.com", "test-model")

    private fun mockResponse(response: Mono<Map<*, *>>) {
        every { webClientBuilder.build() } returns webClient
        every { webClient.post() } returns requestBodyUriSpec
        every { requestBodyUriSpec.uri(any<String>()) } returns requestBodySpec
        every { requestBodySpec.header(any(), any()) } returns requestBodySpec
        every { requestBodySpec.bodyValue(capture(requestBody)) } returns requestHeadersSpec
        every { requestHeadersSpec.retrieve() } returns responseSpec
        every { responseSpec.bodyToMono(Map::class.java) } returns response
    }

    private fun mockReply(text: String) =
        mockResponse(Mono.just(mapOf("content" to listOf(mapOf("type" to "text", "text" to text)))))

    private fun assertFails(generator: FlashcardGenerator = this.generator) {
        assertThatThrownBy { generator.generate("Protamine reverses heparin.", null) }
            .isInstanceOf(ExternalServiceException::class.java)
            .hasMessage("Could not make a flashcard. Please try again.")
            .hasCauseInstanceOf(Exception::class.java)
    }

    @Test
    fun `parses a card and sends the stem and rationale in tags to the configured model`() {
        mockReply("""{"front": " Heparin antidote? ", "back": "Protamine sulfate"}""")

        val content = generator.generate("Protamine reverses heparin.", "Which antidote?")

        assertThat(content).isEqualTo(FlashcardContent("Heparin antidote?", "Protamine sulfate"))
        val body = requestBody.captured as Map<*, *>
        assertThat(body["model"]).isEqualTo("test-model")
        assertThat(body["max_tokens"]).isEqualTo(4096)
        assertThat(body["messages"].toString())
            .contains("<question_stem>\nWhich antidote?\n</question_stem>")
            .contains("<rationale>\nProtamine reverses heparin.\n</rationale>")
    }

    @Test
    fun `accepts JSON in a code fence`() {
        mockReply("```json\n{\"front\": \"Q\", \"back\": \"A\"}\n```")

        assertThat(generator.generate("r", null)).isEqualTo(FlashcardContent("Q", "A"))
    }

    @Test
    fun `two blank fields mean there is no fact to make a card from`() {
        mockReply("""{"front": "", "back": "  "}""")

        assertThatThrownBy { generator.generate("Question generation encountered an error: x", null) }
            .isInstanceOf(ValidationException::class.java)
            .hasMessage("This rationale has no clinical fact to make a card from.")
        assertThat((requestBody.captured as Map<*, *>)["system"].toString())
            .contains("states no clinical fact", """{"front": "", "back": ""}""")
    }

    @Test
    fun `unusable replies fail`() {
        listOf(
            "not json",
            "",
            "{broken",
            """{"front": "Q"}""",
            """{"front": "  ", "back": "A"}""",
            """{"front": "Q", "back": ""}""",
            """{"front": ""}""",
            """{"front": null, "back": null}""",
            """{}""",
            """{"front": "Q", "back": null}""",
            """{"front": "Q", "back": 5}""",
            """{"front": "${"q".repeat(301)}", "back": "A"}""",
            """{"front": "Q", "back": "${"a".repeat(601)}"}"""
        ).forEach {
            mockReply(it)
            assertFails()
        }
    }

    @Test
    fun `HTTP error, empty body and missing text fail`() {
        listOf<Mono<Map<*, *>>>(
            Mono.error(RuntimeException("500 from Claude")),
            Mono.empty(),
            Mono.just(mapOf("error" to "x")),
            Mono.just(mapOf("content" to emptyList<Any>())),
            Mono.just(mapOf("stop_reason" to "refusal", "content" to emptyList<Any>()))
        ).forEach {
            mockResponse(it)
            assertFails()
        }
    }

    @Test
    fun `waits at most 45 seconds`() {
        val mono: Mono<Map<*, *>> = mockk()
        every { mono.block(Duration.ofSeconds(45)) } throws IllegalStateException("Timeout on blocking read")
        mockResponse(mono)

        assertFails()
        verify { mono.block(Duration.ofSeconds(45)) }
    }

    @Test
    fun `missing API key fails without calling Claude`() {
        assertFails(FlashcardGenerator(webClientBuilder, "", "https://api.test.com", "test-model"))
        verify(exactly = 0) { webClientBuilder.build() }
    }
}
