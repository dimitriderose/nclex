package com.nclex.question

import com.nclex.audit.AuditLogger
import com.nclex.config.RateLimitService
import com.nclex.exception.ExternalServiceException
import com.nclex.exception.RateLimitException
import com.nclex.model.AuditLog
import com.nclex.model.ContentCache
import com.nclex.repository.ContentCacheRepository
import com.nclex.repository.DrugCount
import com.nclex.repository.GeneratedQuestionRepository
import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.nclex.textbook.TextbookService
import com.nclex.textbook.sharedTextbooks
import io.mockk.*
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Nested
import org.junit.jupiter.api.Test
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpMethod
import org.springframework.web.reactive.function.client.WebClient
import org.springframework.web.reactive.function.client.WebClientRequestException
import org.springframework.web.reactive.function.client.WebClientResponseException
import reactor.core.publisher.Mono
import java.io.IOException
import java.net.ConnectException
import java.net.URI
import java.net.UnknownHostException
import java.time.Duration
import java.time.Instant
import java.util.Collections
import java.util.UUID
import java.util.concurrent.TimeoutException

class QuestionGenerationServiceTest {

    private val webClientBuilder: WebClient.Builder = mockk()
    private val webClient: WebClient = mockk()
    private val requestBodyUriSpec: WebClient.RequestBodyUriSpec = mockk()
    private val requestBodySpec: WebClient.RequestBodySpec = mockk()
    private val requestHeadersSpec: WebClient.RequestHeadersSpec<*> = mockk()
    private val responseSpec: WebClient.ResponseSpec = mockk()
    private val contentCacheRepository: ContentCacheRepository = mockk()
    private val rateLimitService: RateLimitService = mockk()
    private val auditLogger: AuditLogger = mockk()

    private val generatedQuestionRepository: GeneratedQuestionRepository = mockk {
        every { countByDrug(any()) } returns emptyList()
    }
    private val drugRotation = DrugRotation(generatedQuestionRepository)

    private lateinit var service: QuestionGenerationService

    @BeforeEach
    fun setUp() {
        every { auditLogger.log(any(), any(), any(), any(), any()) } returns AuditLog(eventType = "test")
        service = QuestionGenerationService(
            webClient = webClientBuilder,
            contentCacheRepository = contentCacheRepository,
            rateLimitService = rateLimitService,
            auditLogger = auditLogger,
            answerChecker = AnswerChecker(),
            textbookService = sharedTextbooks,
            drugRotation = drugRotation,
            apiKey = "test-key",
            apiUrl = "https://api.test.com",
            model = "test-model"
        )
    }

    private fun mockClaudeCall(responseJson: String) {
        every { webClientBuilder.build() } returns webClient
        every { webClient.post() } returns requestBodyUriSpec
        every { requestBodyUriSpec.uri(any<String>()) } returns requestBodySpec
        every { requestBodySpec.header(any(), any()) } returns requestBodySpec
        every { requestBodySpec.bodyValue(any()) } returns requestHeadersSpec
        every { requestHeadersSpec.retrieve() } returns responseSpec
        every { responseSpec.bodyToMono(Map::class.java) } returns Mono.just(
            mapOf("content" to listOf(mapOf("type" to "text", "text" to responseJson)))
        )
    }

    private val validationOk = """{"isValid":true,"confidence":0.9,"reasoning":"ok"}"""
    private val solvesA = """{"answerIds":["A"],"numericAnswer":null,"flaw":null}"""

    private val sentBodies = Collections.synchronizedList(mutableListOf<Map<*, *>>())
    private val waits = Collections.synchronizedList(mutableListOf<Duration>())

    /** Behaves like [reply], noting how long the service is willing to wait for it. */
    private fun timed(reply: Mono<Map<*, *>>): Mono<Map<*, *>> {
        val wrapper: Mono<Map<*, *>> = mockk()
        every { wrapper.timeout(any<Duration>()) } answers {
            val wait = firstArg<Duration>()
            waits.add(wait)
            reply.timeout(wait)
        }
        return wrapper
    }

    private fun kind(body: Map<*, *>): String {
        val system = body["system"] as String
        return when {
            "question writer" in system -> "generation"
            "NCJMM validation" in system -> "validation"
            else -> "solve"
        }
    }

    private fun callsOf(kind: String) = sentBodies.toList().count { kind(it) == kind }

    private fun textReply(text: String): Mono<Map<*, *>> =
        Mono.just(mapOf("content" to listOf(mapOf("type" to "text", "text" to text))))

    /** The tag and answer checks run concurrently, so replies are chosen by prompt, not call order. */
    private fun mockClaude(
        question: String,
        validation: String = validationOk,
        validationReply: Mono<Map<*, *>>? = null,
        vararg solves: Mono<Map<*, *>> = arrayOf(textReply(solvesA))
    ) {
        val solveQueue = ArrayDeque(solves.toList())
        fun headersFor(reply: () -> Mono<Map<*, *>>): WebClient.RequestHeadersSpec<*> {
            val headers: WebClient.RequestHeadersSpec<*> = mockk()
            val response: WebClient.ResponseSpec = mockk()
            every { headers.retrieve() } returns response
            every { response.bodyToMono(Map::class.java) } answers { timed(reply()) }
            return headers
        }
        val byKind = mapOf(
            "generation" to headersFor { textReply(question) },
            "validation" to headersFor { validationReply ?: textReply(validation) },
            "solve" to headersFor { if (solveQueue.size > 1) solveQueue.removeFirst() else solveQueue.first() }
        )
        every { webClientBuilder.build() } returns webClient
        every { webClient.post() } returns requestBodyUriSpec
        every { requestBodyUriSpec.uri(any<String>()) } returns requestBodySpec
        every { requestBodySpec.header(any(), any()) } returns requestBodySpec
        every { requestBodySpec.bodyValue(any()) } answers {
            val body = firstArg<Map<*, *>>()
            sentBodies.add(body)
            byKind.getValue(kind(body))
        }
    }

    // ── generateQuestion ────────────────────────────────────────────

    @Nested
    inner class GenerateQuestion {

        @Test
        fun `rate limit exceeded throws RateLimitException`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns false

            assertThatThrownBy {
                service.generateQuestion("topic", "mc", "medium", null, null, "user1")
            }.isInstanceOf(RateLimitException::class.java)
        }

        @Test
        fun `background generation is refused by the background allowance`() {
            every { rateLimitService.tryConsumeBackgroundClaude("user1") } returns false

            assertThatThrownBy {
                service.generateQuestion("topic", "mc", "medium", null, null, "user1", background = true)
            }.isInstanceOf(RateLimitException::class.java)
            verify(exactly = 0) { rateLimitService.tryConsumeClaude(any()) }
        }

        @Test
        fun `successful generation returns validated question`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            val questionJson = """
                {
                    "stem": "What is the priority nursing action?",
                    "options": [
                        {"id": "A", "text": "Assess vitals", "isCorrect": true},
                        {"id": "B", "text": "Call MD", "isCorrect": false},
                        {"id": "C", "text": "Document", "isCorrect": false},
                        {"id": "D", "text": "Educate", "isCorrect": false}
                    ],
                    "rationale": "Assessment is priority",
                    "ncjmmStep": "recognize_cues",
                    "subtopic": "vitals",
                    "source": "OpenStax",
                    "sourceKey": "ch1"
                }
            """.trimIndent()

            val validationJson = """
                {"isValid": true, "suggestedStep": null, "confidence": 0.95, "reasoning": "Correct"}
            """.trimIndent()

            mockClaude(questionJson, validationJson)

            val result = service.generateQuestion("Pharmacology", "mc", "medium", null, null, "user1")

            assertThat(result.stem).isEqualTo("What is the priority nursing action?")
            assertThat(result.ncjmmValidated).isTrue()
            assertThat(result.topic).isEqualTo("Pharmacology")
            assertThat(result.type).isEqualTo("mc")
            verify { auditLogger.log(eq("QUESTION_GENERATED"), any(), any(), any(), any()) }
        }

        @Test
        fun `validation says invalid uses suggested step`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            val questionJson = """
                {
                    "stem": "Test question",
                    "options": [{"id": "A", "text": "A", "isCorrect": true}, {"id": "B", "text": "B", "isCorrect": false}],
                    "rationale": "reason",
                    "ncjmmStep": "recognize_cues"
                }
            """.trimIndent()

            val validationJson = """
                {"isValid": false, "suggestedStep": "analyze_cues", "confidence": 0.8, "reasoning": "Should be analyze"}
            """.trimIndent()

            mockClaude(questionJson, validationJson)

            val result = service.generateQuestion("topic", "mc", "medium", null, null, "user1")
            assertThat(result.ncjmmStep).isEqualTo("analyze_cues")
            assertThat(result.ncjmmValidated).isTrue()
        }
    }

    // ── answer check ────────────────────────────────────────────────

    @Nested
    inner class AnswerCheckOnGeneration {

        private val questionJson = """{"stem":"Q","rationale":"R",
            "options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}]}"""
        private val solvesB = """{"answerIds":["B"],"flaw":null}"""
        private val userId = UUID.randomUUID()

        @BeforeEach
        fun allow() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()
        }

        private fun generate() = service.generateQuestion("topic", "mc", "medium", null, null, userId.toString())

        @Test
        fun `a failed check rejects the question and audits it`() {
            val metadata = slot<Map<String, Any>>()
            every { auditLogger.log(eq("QUESTION_REJECTED"), any(), any(), any(), capture(metadata)) } returns
                AuditLog(eventType = "test")
            mockClaude(questionJson, solves = arrayOf(textReply(solvesB)))

            assertThatThrownBy { generate() }
                .isInstanceOf(AnswerCheckFailedException::class.java)
                .isInstanceOf(ExternalServiceException::class.java)

            assertThat(metadata.captured).containsEntry("topic", "topic").containsEntry("questionType", "mc")
                .containsEntry("stem", "Q").containsKey("reason")
            verify { auditLogger.log(eq("QUESTION_REJECTED"), eq(userId), any(), any(), any()) }
            verify(exactly = 0) { auditLogger.log(eq("QUESTION_GENERATED"), any(), any(), any(), any()) }
        }

        @Test
        fun `an unusable reply is retried once`() {
            mockClaude(questionJson, solves = arrayOf(textReply("no idea"), textReply(solvesA)))

            assertThat(generate().stem).isEqualTo("Q")
            assertThat(callsOf("solve")).isEqualTo(2)
        }

        @Test
        fun `a check that stays unavailable throws and nothing is returned`() {
            mockClaude(questionJson, solves = arrayOf(Mono.error(RuntimeException("overloaded"))))

            assertThatThrownBy { generate() }
                .isInstanceOf(ExternalServiceException::class.java)
                .isNotInstanceOf(AnswerCheckFailedException::class.java)

            assertThat(callsOf("solve")).isEqualTo(2)
            verify(exactly = 0) { auditLogger.log(eq("QUESTION_GENERATED"), any(), any(), any(), any()) }
            verify(exactly = 0) { auditLogger.log(eq("QUESTION_REJECTED"), any(), any(), any(), any()) }
        }

        @Test
        fun `checkAnswer solves the question through Claude`() {
            mockClaude(questionJson)
            val question = generate()

            assertThat(service.checkAnswer(question)).isEqualTo(AnswerCheckResult.Passed)
        }
    }

    // ── unusable replies ────────────────────────────────────────────

    @Nested
    inner class UnusableReply {

        private fun assertThrowsOn(stopReason: String, message: String) {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()
            mockClaudeCall("")
            every { responseSpec.bodyToMono(Map::class.java) } returns Mono.just(
                mapOf(
                    "stop_reason" to stopReason,
                    "content" to listOf(mapOf("type" to "text", "text" to """{"stem": "Half a ques"""))
                )
            )

            // Must throw: a returned placeholder would be saved to the shared bank
            assertThatThrownBy {
                service.generateQuestion("topic", "mc", "medium", null, null, "user1")
            }.isInstanceOf(ExternalServiceException::class.java)
                .hasMessageContaining(message)
        }

        @Test
        fun `truncated reply throws`() = assertThrowsOn("max_tokens", "cut off")

        @Test
        fun `refused reply throws`() = assertThrowsOn("refusal", "declined")
    }

    // ── generateBatch ───────────────────────────────────────────────

    @Nested
    inner class GenerateBatch {

        @Test
        fun `caps count at 20`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns false // all fail with rate limit

            // Should attempt at most 20 even if count=50
            val results = service.generateBatch(listOf("topic"), 50, listOf("mc"), "medium", "user1")
            assertThat(results).isEmpty() // all failed, but the count was capped
        }

        @Test
        fun `handles individual failures gracefully`() {
            // First call succeeds, second fails
            var callCount = 0
            every { rateLimitService.tryConsumeClaude(any()) } answers {
                callCount++
                callCount == 1 // only first succeeds
            }
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            val questionJson = """
                {"stem":"Q","options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}],"rationale":"R","ncjmmStep":"recognize_cues"}
            """.trimIndent()
            val validationJson = """{"isValid":true,"confidence":0.9,"reasoning":"ok"}"""

            mockClaude(questionJson, validationJson)

            val results = service.generateBatch(listOf("t1", "t2"), 3, listOf("mc"), "medium", "user1")
            assertThat(results.size).isLessThanOrEqualTo(3)
        }
    }

    // ── validateNCJMMTag ────────────────────────────────────────────

    @Nested
    inner class ValidateNCJMMTag {

        @Test
        fun `API failure returns fallback ValidationResult with isValid true`() {
            every { webClientBuilder.build() } throws RuntimeException("API down")

            val result = service.validateNCJMMTag("stem", "recognize_cues", "rationale")

            assertThat(result.isValid).isTrue()
            assertThat(result.confidence).isEqualTo(0.5)
            assertThat(result.reasoning).contains("Validation unavailable")
        }

        @Test
        fun `successful validation returns parsed result`() {
            val validationJson = """
                {"isValid": false, "suggestedStep": "take_action", "confidence": 0.85, "reasoning": "Should be action"}
            """.trimIndent()
            mockClaudeCall(validationJson)

            val result = service.validateNCJMMTag("stem", "recognize_cues", "rationale")

            assertThat(result.isValid).isFalse()
            assertThat(result.suggestedStep).isEqualTo("take_action")
            assertThat(result.confidence).isCloseTo(0.85, org.assertj.core.data.Offset.offset(0.01))
        }
    }

    // ── parseQuestionResponse (tested via generateQuestion) ─────────

    @Nested
    inner class ParseQuestionResponse {

        @Test
        fun `malformed JSON throws instead of returning a placeholder question`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()
            mockClaude("not valid json")

            assertThatThrownBy {
                service.generateQuestion("topic", "mc", "medium", null, null, "user1")
            }.isInstanceOf(ExternalServiceException::class.java)

            assertThat(callsOf("solve")).isZero()
            verify(exactly = 0) { auditLogger.log(eq("QUESTION_GENERATED"), any(), any(), any(), any()) }
        }

        @Test
        fun `valid JSON with markdown code blocks parses correctly`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            val wrappedJson = """```json
                {"stem":"Test","options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false},{"id":"C","text":"C","isCorrect":false},{"id":"D","text":"D","isCorrect":false}],"rationale":"R","ncjmmStep":"analyze_cues","subtopic":"sub","source":"src","sourceKey":"key"}
            ```""".trimIndent()
            val validationJson = """{"isValid":true,"confidence":0.9,"reasoning":"ok"}"""

            mockClaude(wrappedJson, validationJson)

            val result = service.generateQuestion("topic", "mc", "medium", null, null, "user1")
            assertThat(result.stem).isEqualTo("Test")
            assertThat(result.ncjmmStep).isEqualTo("analyze_cues")
        }

        @Test
        fun `a copied stored key is made readable, and sourceKey is the topic`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()
            mockClaude(
                """{"stem":"Q","options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}],"rationale":"R","source":"[Source: fda_labels/fda_labels:canagliflozin]","sourceKey":"fda_labels:canagliflozin"}"""
            )

            val result = service.generateQuestion("topic", "mc", "medium", null, null, "user1")

            assertThat(result.source).isEqualTo("FDA label: canagliflozin")
            assertThat(result.sourceKey).isEqualTo("topic")
            val system = sentBodies.toList().single { kind(it) == "generation" }["system"] as String
            assertThat(system).contains("\"FDA label: warfarin\". Join several with \"; \".").doesNotContain("sourceKey")
        }

        @Test
        fun `sata question type sets partialCredit to true`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            val questionJson = """{"stem":"Q","options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}],"rationale":"R","ncjmmStep":"recognize_cues"}"""
            val validationJson = """{"isValid":true,"confidence":0.9,"reasoning":"ok"}"""

            mockClaude(questionJson, validationJson)

            val result = service.generateQuestion("topic", "sata", "medium", null, null, "user1")
            assertThat(result.partialCredit).isTrue()
        }
    }

    // ── parseValidationResponse ─────────────────────────────────────

    @Nested
    inner class ParseValidationResponse {

        @Test
        fun `malformed JSON returns fallback`() {
            mockClaudeCall("this is not json")
            // validateNCJMMTag catches parse errors internally
            val result = service.validateNCJMMTag("stem", "step", "rationale")
            // The parseValidationResponse returns isValid=true on parse error
            assertThat(result.isValid).isTrue()
        }
    }

    // ── gatherContentContext ────────────────────────────────────────

    @Nested
    inner class GatherContentContext {

        @Test
        fun `cache search succeeds with entries`() {
            val cache = ContentCache(
                contentKey = "key1",
                source = "OpenStax",
                data = mapOf("info" to "test"),
                expiresAt = Instant.now().plusSeconds(3600)
            )
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns listOf(cache)

            val questionJson = """{"stem":"Q","options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}],"rationale":"R","ncjmmStep":"recognize_cues"}"""
            val validationJson = """{"isValid":true,"confidence":0.9,"reasoning":"ok"}"""

            mockClaude(questionJson, validationJson)

            val result = service.generateQuestion("topic", "mc", "medium", null, null, "user1")
            assertThat(result).isNotNull
            verify { contentCacheRepository.searchByKeyOrSource("topic", any()) }
        }

        @Test
        fun `cache throws exception continues gracefully`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } throws RuntimeException("DB error")

            val questionJson = """{"stem":"Q","options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}],"rationale":"R","ncjmmStep":"recognize_cues"}"""
            val validationJson = """{"isValid":true,"confidence":0.9,"reasoning":"ok"}"""

            mockClaude(questionJson, validationJson)

            val result = service.generateQuestion("topic", "mc", "medium", null, null, "user1")
            assertThat(result).isNotNull
        }

        @Test
        fun `with extraContext adds it to prompt`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            val questionJson = """{"stem":"Q","options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}],"rationale":"R","ncjmmStep":"recognize_cues"}"""
            val validationJson = """{"isValid":true,"confidence":0.9,"reasoning":"ok"}"""

            mockClaude(questionJson, validationJson)

            val context = mapOf<String, Any>("hint" to "focus on dosage")
            val result = service.generateQuestion("topic", "mc", "medium", null, context, "user1")
            assertThat(result).isNotNull
        }
    }

    // ── callClaude ──────────────────────────────────────────────────

    @Nested
    inner class CallClaude {

        @Test
        fun `blank API key throws ExternalServiceException`() {
            val serviceNoKey = QuestionGenerationService(
                webClient = webClientBuilder,
                contentCacheRepository = contentCacheRepository,
                rateLimitService = rateLimitService,
                auditLogger = auditLogger,
                answerChecker = AnswerChecker(),
                textbookService = sharedTextbooks,
                drugRotation = drugRotation,
                apiKey = "",
                apiUrl = "https://api.test.com",
                model = "test-model"
            )
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { rateLimitService.refundClaude(any()) } just runs
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            assertThatThrownBy {
                serviceNoKey.generateQuestion("topic", "mc", "medium", null, null, "user1")
            }.isInstanceOf(ClaudeUnavailableException::class.java)
                .hasMessageContaining("API key not configured")
            verify { rateLimitService.refundClaude("user1") }
        }
    }

    // ── Claude not serving a call ──────────────────────────────────

    @Nested
    inner class Unavailable {

        private val allowance = RateLimitService(1, 1, 1, 1, 5, 60, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 10, 60, 30, 30, 60, 120, 60)
        private val questionJson = """{"stem":"Q","rationale":"R","ncjmmStep":"recognize_cues",
            "options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}]}"""

        @BeforeEach
        fun emptyContent() {
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()
        }

        private fun generate() = QuestionGenerationService(
            webClientBuilder, contentCacheRepository, allowance, auditLogger, AnswerChecker(), sharedTextbooks, drugRotation,
            "test-key", "https://api.test.com", "test-model"
        ).generateQuestion("topic", "mc", "medium", null, null, "user1")

        private fun claudeFails(error: Throwable) {
            mockClaudeCall("{}")
            every { responseSpec.bodyToMono(Map::class.java) } returns Mono.error(error)
        }

        private fun left() = allowance.claudeBuckets.getIfPresent("user1")!!.availableTokens

        private fun requestError(cause: Exception) =
            WebClientRequestException(cause, HttpMethod.POST, URI("https://api.test.com"), HttpHeaders())

        private fun httpError(status: Int) =
            WebClientResponseException.create(status, "No", HttpHeaders(), "secret body".toByteArray(), null)

        @Test
        fun `an HTTP error says only the status and leaves the allowance unchanged`() {
            for (status in listOf(404, 529)) {
                claudeFails(httpError(status))

                assertThatThrownBy { generate() }
                    .isInstanceOf(ClaudeUnavailableException::class.java)
                    .hasMessage("Claude answered $status")
                assertThat(left()).isEqualTo(5)
            }
        }

        @Test
        fun `no connection leaves the allowance unchanged`() {
            for (cause in listOf(ConnectException("refused"), UnknownHostException("api.test.com"))) {
                claudeFails(requestError(cause))

                assertThatThrownBy { generate() }.isInstanceOf(ClaudeUnavailableException::class.java)
                assertThat(left()).isEqualTo(5)
            }
        }

        @Test
        fun `a connection lost part way is counted`() {
            claudeFails(requestError(IOException("reset")))

            assertThatThrownBy { generate() }.isInstanceOf(WebClientRequestException::class.java)
            assertThat(left()).isEqualTo(4)
        }

        @Test
        fun `a timeout is counted, as Claude may have done the work`() {
            claudeFails(TimeoutException())

            assertThatThrownBy { generate() }
                .isInstanceOf(ExternalServiceException::class.java)
                .isNotInstanceOf(ClaudeUnavailableException::class.java)
            assertThat(left()).isEqualTo(4)
        }

        @Test
        fun `a reply that can't be decoded is counted`() {
            claudeFails(httpError(200))

            assertThatThrownBy { generate() }.isInstanceOf(WebClientResponseException::class.java)
            assertThat(left()).isEqualTo(4)
        }

        @Test
        fun `a question written but not checked is counted`() {
            mockClaude(questionJson, solves = arrayOf(Mono.error(httpError(529))))

            assertThatThrownBy { generate() }
                .isInstanceOf(ExternalServiceException::class.java)
                .isNotInstanceOf(ClaudeUnavailableException::class.java)
            assertThat(left()).isEqualTo(4)
        }
    }

    @Nested
    inner class CallTimeout {

        private val clock = MutableClock()
        private val questionJson = """{"stem":"Q","rationale":"R","ncjmmStep":"recognize_cues",
            "options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}]}"""
        private val moveToAnalyze = """{"isValid":false,"suggestedStep":"analyze_cues"}"""

        @BeforeEach
        fun allow() {
            service.clock = clock
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()
        }

        private fun generate(deadline: Instant?) =
            service.generateQuestion("topic", "mc", "medium", null, null, "user1", deadline)

        private fun question() = GeneratedQuestionResponse(
            id = "id", type = "mc", stem = "Q",
            options = listOf(QuestionOptionDTO("A", "A", true), QuestionOptionDTO("B", "B", false)),
            rationale = "R", ncjmmStep = "recognize_cues", ncjmmValidated = false, topic = "topic",
            subtopic = null, difficulty = "medium", source = "src", sourceKey = "key",
            partialCredit = null, calculation = null, createdAt = "now"
        )

        private fun assertTimedOut(result: AnswerCheckResult) {
            // replied = true, so the background job counts an attempt and moves on
            assertThat(result).isEqualTo(AnswerCheckResult.Unavailable("Claude did not answer in time", replied = true))
        }

        @Test
        fun `without a deadline every call waits 90 seconds`() {
            mockClaude(questionJson)

            generate(null)

            assertThat(waits).containsExactly(*Array(3) { Duration.ofSeconds(90) })
        }

        @Test
        fun `a nearer deadline caps the generation, tag validation and answer check`() {
            mockClaude(questionJson)

            generate(clock.now.plusSeconds(30))

            assertThat(waits).containsExactly(*Array(3) { Duration.ofSeconds(30) })
        }

        @Test
        fun `a passed deadline fails without calling Claude`() {
            assertThatThrownBy { generate(clock.now) }
                .isInstanceOf(ExternalServiceException::class.java)
                .hasMessage("Claude did not answer in time")

            verify(exactly = 0) { webClientBuilder.build() }
        }

        @Test
        fun `an answer check that gets no reply in time is reported as timed out`() {
            mockClaude(questionJson, solves = arrayOf(Mono.never()))

            assertTimedOut(service.checkAnswer(question(), clock.now.plusMillis(50)))
        }

        @Test
        fun `a timeout from the reply itself is reported the same way`() {
            mockClaude(questionJson, solves = arrayOf(Mono.error(TimeoutException())))

            assertTimedOut(service.checkAnswer(question()))
        }

        @Test
        fun `a tag validation that times out keeps the original tag`() {
            mockClaude(questionJson, moveToAnalyze, validationReply = Mono.never())

            assertThat(generate(clock.now.plusMillis(200)).ncjmmStep).isEqualTo("recognize_cues")
        }
    }

    // ── parseQuestionResponse - dosage type ──────────────────────────

    @Nested
    inner class DosageType {

        @Test
        fun `dosage question type includes calculation field`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            val questionJson = """{
                "stem":"Calculate the dosage",
                "options":[{"id":"A","text":"2.5 mg","isCorrect":true},{"id":"B","text":"5 mg","isCorrect":false}],
                "rationale":"Calculation based on weight",
                "ncjmmStep":"generate_solutions",
                "calculation":{"formula":"dose = weight * factor","correctAnswer":2.5,"unit":"mg","tolerance":0.1}
            }""".trimIndent()
            val validationJson = """{"isValid":true,"confidence":0.9,"reasoning":"ok"}"""

            mockClaude(questionJson, validationJson, solves = arrayOf(textReply("""{"numericAnswer":2.5,"flaw":null}""")))

            val result = service.generateQuestion("dosage", "dosage", "medium", null, null, "user1")

            assertThat(result.calculation).isNotNull
            assertThat(result.calculation!!.formula).isEqualTo("dose = weight * factor")
            assertThat(result.calculation!!.correctAnswer).isEqualTo(2.5)
            assertThat(result.calculation!!.unit).isEqualTo("mg")
            assertThat(result.calculation!!.tolerance).isEqualTo(0.1)
        }

        @Test
        fun `non-dosage question type has no partialCredit`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            val questionJson = """{"stem":"Q","options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}],"rationale":"R","ncjmmStep":"recognize_cues"}"""
            val validationJson = """{"isValid":true,"confidence":0.9,"reasoning":"ok"}"""

            mockClaude(questionJson, validationJson)

            val result = service.generateQuestion("topic", "mc", "medium", null, null, "user1")
            assertThat(result.partialCredit).isNull()
        }

        @Test
        fun `null calculation in JSON results in null calculation`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            val questionJson = """{"stem":"Q","options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}],"rationale":"R","ncjmmStep":"recognize_cues","calculation":null}"""
            val validationJson = """{"isValid":true,"confidence":0.9,"reasoning":"ok"}"""

            mockClaude(questionJson, validationJson)

            val result = service.generateQuestion("topic", "mc", "medium", null, null, "user1")
            assertThat(result.calculation).isNull()
        }
    }

    // ── callClaude edge cases ──────────────────────────────────────

    @Nested
    inner class CallClaudeEdgeCases {

        @Test
        fun `empty response body throws ExternalServiceException`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            every { webClientBuilder.build() } returns webClient
            every { webClient.post() } returns requestBodyUriSpec
            every { requestBodyUriSpec.uri(any<String>()) } returns requestBodySpec
            every { requestBodySpec.header(any(), any()) } returns requestBodySpec
            every { requestBodySpec.bodyValue(any()) } returns requestHeadersSpec
            every { requestHeadersSpec.retrieve() } returns responseSpec
            every { responseSpec.bodyToMono(Map::class.java) } returns Mono.empty()

            assertThatThrownBy {
                service.generateQuestion("topic", "mc", "medium", null, null, "user1")
            }.isInstanceOf(ExternalServiceException::class.java)
                .hasMessageContaining("Empty response")
        }

        @Test
        fun `invalid content format throws ExternalServiceException`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            every { webClientBuilder.build() } returns webClient
            every { webClient.post() } returns requestBodyUriSpec
            every { requestBodyUriSpec.uri(any<String>()) } returns requestBodySpec
            every { requestBodySpec.header(any(), any()) } returns requestBodySpec
            every { requestBodySpec.bodyValue(any()) } returns requestHeadersSpec
            every { requestHeadersSpec.retrieve() } returns responseSpec
            every { responseSpec.bodyToMono(Map::class.java) } returns Mono.just(mapOf("no_content" to "value"))

            assertThatThrownBy {
                service.generateQuestion("topic", "mc", "medium", null, null, "user1")
            }.isInstanceOf(ExternalServiceException::class.java)
                .hasMessageContaining("Invalid response format")
        }

        @Test
        fun `response with no text content throws ExternalServiceException`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            every { webClientBuilder.build() } returns webClient
            every { webClient.post() } returns requestBodyUriSpec
            every { requestBodyUriSpec.uri(any<String>()) } returns requestBodySpec
            every { requestBodySpec.header(any(), any()) } returns requestBodySpec
            every { requestBodySpec.bodyValue(any()) } returns requestHeadersSpec
            every { requestHeadersSpec.retrieve() } returns responseSpec
            every { responseSpec.bodyToMono(Map::class.java) } returns Mono.just(
                mapOf("content" to listOf(mapOf("type" to "image", "url" to "http://...")))
            )

            assertThatThrownBy {
                service.generateQuestion("topic", "mc", "medium", null, null, "user1")
            }.isInstanceOf(ExternalServiceException::class.java)
                .hasMessageContaining("No text content")
        }
    }

    // ── Companion object ──────────────────────────────────────────

    @Nested
    inner class CompanionObject {

        @Test
        fun `NCJMM_STEPS has all 6 steps`() {
            assertThat(QuestionGenerationService.NCJMM_STEPS).hasSize(6)
            assertThat(QuestionGenerationService.NCJMM_STEPS).contains("recognize_cues", "take_action", "evaluate_outcomes")
        }

        @Test
        fun `QUESTION_TYPES has expected types`() {
            assertThat(QuestionGenerationService.QUESTION_TYPES).contains("mc", "sata", "dosage", "pharmacology")
        }
    }

    // ── parseQuestionResponse missing field branches ─────────────────

    @Nested
    inner class ParseQuestionResponseMissingFields {

        @Test
        fun `options with missing text are rejected without calling Claude again`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()
            mockClaude("""{"stem":"Q","options":[{"isCorrect":true},{"id":"B"}],"rationale":"R"}""")

            assertThatThrownBy {
                service.generateQuestion("topic", "mc", "medium", null, null, "user1")
            }.isInstanceOf(AnswerCheckFailedException::class.java)

            assertThat(callsOf("validation")).isZero()
            assertThat(callsOf("solve")).isZero()
        }

        @Test
        fun `missing stem throws`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()
            mockClaude("""{"options":[{"id":"A","text":"A","isCorrect":true}],"rationale":"R"}""")

            assertThatThrownBy {
                service.generateQuestion("topic", "mc", "medium", null, null, "user1")
            }.isInstanceOf(ExternalServiceException::class.java)
                .isNotInstanceOf(AnswerCheckFailedException::class.java)
        }

        @Test
        fun `JSON with missing ncjmmStep uses default`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()
            mockClaude(
                """{"stem":"Q","rationale":"R",
                    "options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}]}"""
            )

            val result = service.generateQuestion("topic", "mc", "medium", null, null, "user1")
            assertThat(result.ncjmmStep).isEqualTo("recognize_cues") // default
        }

        @Test
        fun `requested difficulty wins over whatever the reply says`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            for (replyDifficulty in listOf(""""difficulty":"easy",""", "")) {
                mockClaude(
                    """{"stem":"Q","rationale":"R",$replyDifficulty
                        "options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}]}"""
                )

                val result = service.generateQuestion("topic", "mc", "hard", null, null, "user1")

                assertThat(result.difficulty).isEqualTo("hard")
            }
        }

        @Test
        fun `requested difficulty is what gets saved in the bank`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()
            mockClaude(
                """{"stem":"Q","rationale":"R","difficulty":"easy",
                    "options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}]}"""
            )
            val repository: com.nclex.repository.GeneratedQuestionRepository = mockk()
            val persistence: QuestionBankPersistence = mockk()
            every { repository.findSubtopics(any(), any()) } returns emptyList()
            every { repository.findUnattemptedForUser(any(), any(), any(), any(), any(), any(), any(), any()) } returns emptyList()
            every {
                persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
            } answers { firstArg() }
            val bank = QuestionBankService(repository, service, persistence, mockk(), drugRotation)

            val result = bank.getQuestions("topic", "mc", "hard", java.util.UUID.randomUUID(), 1)

            assertThat(result.single().difficulty).isEqualTo("hard")
            verify(exactly = 1) {
                persistence.insertIfAbsent(any(), any(), any(), eq("hard"), any(), any(), any(), any(), any(), any(), any(), any())
            }
        }

        @Test
        fun `JSON without source and sourceKey fields uses defaults`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            // Omit source and sourceKey entirely so tree["source"] returns null (Java null)
            val questionJson = """{
                "stem":"Q","options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}],
                "rationale":"R","ncjmmStep":"recognize_cues"
            }""".trimIndent()
            val validationJson = """{"isValid":true,"confidence":0.9,"reasoning":"ok"}"""

            mockClaude(questionJson, validationJson)

            val result = service.generateQuestion("mytopic", "mc", "medium", null, null, "user1")
            assertThat(result.source).isEqualTo("Generated") // default when missing
            assertThat(result.sourceKey).isEqualTo("mytopic")
        }

        @Test
        fun `calculation with no answer or unit is rejected`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()
            mockClaude("""{"stem":"Q","options":[],"rationale":"R","calculation":{}}""")

            assertThatThrownBy {
                service.generateQuestion("topic", "dosage", "medium", null, null, "user1")
            }.isInstanceOf(AnswerCheckFailedException::class.java)
        }

        @Test
        fun `validation with null suggestedStep keeps original step`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            val questionJson = """{"stem":"Q","options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}],"rationale":"R","ncjmmStep":"recognize_cues"}"""
            // isValid=false but suggestedStep is null
            val validationJson = """{"isValid":false,"suggestedStep":null,"confidence":0.8,"reasoning":"unsure"}"""

            mockClaude(questionJson, validationJson)

            val result = service.generateQuestion("topic", "mc", "medium", null, null, "user1")
            // suggestedStep is null, so original step is kept
            assertThat(result.ncjmmStep).isEqualTo("recognize_cues")
        }

        @Test
        fun `generateQuestion with valid UUID userId`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            val questionJson = """{"stem":"Q","options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}],"rationale":"R","ncjmmStep":"recognize_cues"}"""
            val validationJson = """{"isValid":true,"confidence":0.9,"reasoning":"ok"}"""

            mockClaude(questionJson, validationJson)

            // Use valid UUID string to cover the UUID.fromString success branch
            val validUUID = UUID.randomUUID().toString()
            val result = service.generateQuestion("topic", "mc", "medium", null, null, validUUID)
            assertThat(result).isNotNull
        }
    }

    // ── parseValidationResponse missing field branches ─────────────

    @Nested
    inner class ParseValidationResponseMissingFields {

        @Test
        fun `JSON with missing isValid, confidence, reasoning uses defaults`() {
            // Cover null-coalescing branches in parseValidationResponse
            val validationJson = """{}"""
            mockClaudeCall(validationJson)

            val result = service.validateNCJMMTag("stem", "step", "rationale")
            assertThat(result.isValid).isTrue() // default
            assertThat(result.confidence).isEqualTo(0.5) // default
            assertThat(result.reasoning).isEqualTo("No reasoning provided") // default
        }

        @Test
        fun `suggestedStep value of literal null string is filtered out`() {
            val validationJson = """{"isValid":true,"suggestedStep":"null","confidence":0.9,"reasoning":"ok"}"""
            mockClaudeCall(validationJson)

            val result = service.validateNCJMMTag("stem", "step", "rationale")
            assertThat(result.suggestedStep).isNull() // "null" string filtered by takeIf
        }
    }

    // ── buildGenerationSystemPrompt ─────────────────────────────────

    @Nested
    inner class BuildGenerationSystemPrompt {

        @Test
        fun `with ncjmmStep specified includes must-target instruction`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            val questionJson = """{"stem":"Q","options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}],"rationale":"R","ncjmmStep":"take_action"}"""
            val validationJson = """{"isValid":true,"confidence":0.9,"reasoning":"ok"}"""

            mockClaude(questionJson, validationJson)

            service.generateQuestion("topic", "mc", "hard", "take_action", null, "user1")

            val body = sentBodies.first { kind(it) == "generation" }
            val systemPrompt = body["system"] as String
            assertThat(systemPrompt).contains("take_action")
            assertThat(systemPrompt).contains("MUST target")
        }

        @Test
        fun `without ncjmmStep uses auto-assign instruction`() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            val questionJson = """{"stem":"Q","options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}],"rationale":"R","ncjmmStep":"recognize_cues"}"""
            val validationJson = """{"isValid":true,"confidence":0.9,"reasoning":"ok"}"""

            mockClaude(questionJson, validationJson)

            service.generateQuestion("topic", "mc", "medium", null, null, "user1")

            val body = sentBodies.first { kind(it) == "generation" }
            val systemPrompt = body["system"] as String
            assertThat(systemPrompt).contains("Assign the most appropriate")
        }
    }

    // ── Focused generation ──────────────────────────────────────────

    @Nested
    inner class Focus {

        private val reply = """{"stem":"Q","rationale":"R",
            "options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}]}"""

        @BeforeEach
        fun allow() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            mockClaude(reply)
        }

        private fun generationBody() = sentBodies.toList().single { kind(it) == "generation" }

        private fun userPrompt() = (generationBody()["messages"] as List<*>).single().let { (it as Map<*, *>)["content"] as String }

        private fun generate(topic: String, subtopic: String?, step: String? = null) =
            service.generateQuestion(topic, "mc", "medium", step, null, "user1", subtopic = subtopic)

        private fun stored(key: String) = ContentCache(
            contentKey = key, source = key.substringBefore(':'), data = mapOf("text" to "about $key"),
            expiresAt = Instant.now().plusSeconds(60)
        )

        private fun cacheHolds(vararg keys: String) {
            every { contentCacheRepository.findUnexpiredKeys(any(), any()) } answers {
                firstArg<List<String>>().filter { it in keys }
            }
            every { contentCacheRepository.findByContentKeyIn(any()) } answers { firstArg<List<String>>().map(::stored) }
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()
        }

        @Test
        fun `the prompt requires the sub-topic and the step`() {
            cacheHolds()

            generate("Physiological Adaptation", "Sepsis", "take_action")

            assertThat(generationBody()["system"] as String)
                .contains("The question MUST test \"Sepsis\", and subtopic MUST be exactly \"Sepsis\".")
                .contains("MUST target the 'take_action' NCJMM cognitive step")
            assertThat(userPrompt()).contains("about: Physiological Adaptation, testing Sepsis")
        }

        @Test
        fun `without a sub-topic there is no sub-topic rule`() {
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()

            generate("topic", null)

            assertThat(generationBody()["system"] as String).doesNotContain("MUST test")
            assertThat(userPrompt()).contains("about: topic")
        }

        @Test
        fun `a drug class is grounded in its own drugs`() {
            cacheHolds("fda_labels:insulin glargine", "fda_labels:metformin")

            generate("Pharmacological Therapies", "Insulin")

            assertThat(userPrompt()).contains("about fda_labels:insulin glargine").doesNotContain("metformin")
        }

        @Test
        fun `a condition named like a drug class is grounded in the condition`() {
            cacheHolds("medlineplus:Heart Failure", "medlineplus:Sepsis")

            generate("Physiological Adaptation", "Heart Failure")

            assertThat(userPrompt()).contains("about medlineplus:Heart Failure").doesNotContain("Sepsis")
        }

        @Test
        fun `a sub-topic with no named subject is searched for, and the textbooks still cover it`() {
            every { contentCacheRepository.findUnexpiredKeys(any(), any()) } returns emptyList()
            every { contentCacheRepository.findByContentKeyIn(any()) } returns emptyList()
            every { contentCacheRepository.searchByKeyOrSource("Delegation", any()) } returns emptyList()

            generate("Management of Care", "Delegation")

            assertThat(userPrompt()).contains("3.4 Delegation]")
            verify { contentCacheRepository.searchByKeyOrSource("Delegation", any()) }
        }
    }

    // ── Drug choice ─────────────────────────────────────────────────

    @Nested
    inner class DrugChoice {

        private val reply = """{"stem":"Q","rationale":"R",
            "options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}]}"""
        private val pharmacology = "Pharmacological Therapies"

        @BeforeEach
        fun allow() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()
            cacheHolds()
            mockClaude(reply)
        }

        private fun cacheHolds(vararg drugs: String, others: List<String> = emptyList()) {
            val keys = drugs.map { "fda_labels:$it" } + others
            every { contentCacheRepository.findUnexpiredKeys(any(), any()) } answers {
                firstArg<List<String>>().filter { it in keys }
            }
            every { contentCacheRepository.findByContentKeyIn(any()) } answers {
                firstArg<List<String>>().map {
                    ContentCache(
                        contentKey = it, source = it.substringBefore(':'), data = mapOf("text" to "about $it"),
                        expiresAt = Instant.now().plusSeconds(60)
                    )
                }
            }
        }

        private fun counted(vararg counts: Pair<String, Long>) {
            every { generatedQuestionRepository.countByDrug(any()) } returns counts.map { (name, count) ->
                object : DrugCount {
                    override val drug = name
                    override val total = count
                }
            }
        }

        private fun generate(topic: String = pharmacology, subtopic: String? = null, type: String = "mc") =
            service.generateQuestion(topic, type, "medium", null, null, "user1", subtopic = subtopic)

        private fun generationBody() = sentBodies.toList().single { kind(it) == "generation" }

        private fun system() = generationBody()["system"] as String

        private fun userPrompt() =
            ((generationBody()["messages"] as List<*>).single() as Map<*, *>)["content"] as String

        private fun storedKeys() =
            Regex("""about (\w+:[^}]+)}""").findAll(userPrompt()).map { it.groupValues[1] }.toList()

        @Test
        fun `the drug with the fewest questions is the only one in the prompt`() {
            cacheHolds("canagliflozin", "metformin", "sitagliptin")
            counted("canagliflozin" to 8, "sitagliptin" to 1)

            val question = generate()

            assertThat(question.drug).isEqualTo("metformin")
            assertThat(storedKeys()).containsExactly("fda_labels:metformin")
            assertThat(system())
                .contains("10. The question MUST test metformin: it is the drug the client takes")
                .contains("the drug tested is fixed by rule 10")
                .doesNotContain("rotate among")
            assertThat(userPrompt())
                .contains("[Source: FDA label: metformin] {text=about fda_labels:metformin}")
                .contains("[Source: OpenRN Nursing Pharmacology 3e, 9.4 ")
        }

        @Test
        fun `a drug class picks one of its own drugs, alongside the sub-topic rule`() {
            cacheHolds("liraglutide", "metformin", "furosemide")
            counted("liraglutide" to 1)

            val question = generate(subtopic = "Non-Insulin Diabetes Drugs")

            assertThat(question.drug).isEqualTo("metformin")
            assertThat(storedKeys()).containsExactly("fda_labels:metformin")
            assertThat(system())
                .contains("10. The question MUST test \"Non-Insulin Diabetes Drugs\"")
                .contains("11. The question MUST test metformin")
        }

        @Test
        fun `a class named like a condition leaves the health page out`() {
            cacheHolds("ivabradine", others = listOf("medlineplus:Heart Failure"))

            generate(subtopic = "Heart Failure")

            assertThat(storedKeys()).containsExactly("fda_labels:ivabradine")
        }

        @Test
        fun `a sub-topic that names a drug picks it`() {
            cacheHolds("metformin", "warfarin")

            generate(subtopic = "Warfarin therapy")

            assertThat(system()).contains("MUST test warfarin")
            assertThat(storedKeys()).containsExactly("fda_labels:warfarin")
        }

        @Test
        fun `a drug the books say nothing about gets its class passages`() {
            val textbooks: TextbookService = spyk(sharedTextbooks)
            every {
                textbooks.findPassages(text = "metformin", topic = any(), subtopic = any(), limit = any())
            } returns emptyList()
            cacheHolds("metformin")

            QuestionGenerationService(
                webClientBuilder, contentCacheRepository, rateLimitService, auditLogger, AnswerChecker(),
                textbooks, drugRotation, "test-key", "https://api.test.com", "test-model"
            ).generateQuestion(pharmacology, "mc", "medium", null, null, "user1")

            assertThat(userPrompt()).contains("[Source: OpenRN ")
        }

        @Test
        fun `a dosage question on a class leaves the choice among its drugs to Claude`() {
            cacheHolds("metformin", "liraglutide", "warfarin")

            // Only the prompt matters here: the canned reply has no calculation.
            runCatching { generate(subtopic = "Non-Insulin Diabetes Drugs", type = "dosage") }

            assertThat(storedKeys()).containsExactlyInAnyOrder("fda_labels:metformin", "fda_labels:liraglutide")
            assertThat(system()).doesNotContain("it is the drug the client takes")
        }

        @Test
        fun `a pick is taken back when Claude did no work`() {
            cacheHolds("metformin", "warfarin")
            every { rateLimitService.refundClaude(any()) } just Runs
            every { webClientBuilder.build() } throws ClaudeUnavailableException("down")
            repeat(5) { runCatching { generate(subtopic = "Warfarin therapy") } }

            counted("metformin" to 1)
            assertThat(drugRotation.pick(listOf("warfarin", "metformin"))).isEqualTo("warfarin")
        }

        @Test
        fun `category-wide dosage and other categories are left to Claude`() {
            cacheHolds("metformin", "warfarin")

            for ((topic, type) in listOf(pharmacology to "dosage", "Safety and Infection Control" to "pharmacology")) {
                sentBodies.clear()
                runCatching { generate(topic, type = type) }

                assertThat(storedKeys()).containsExactlyInAnyOrder("fda_labels:metformin", "fda_labels:warfarin")
                assertThat(system()).doesNotContain("MUST test").contains("rotate among")
            }
            verify(exactly = 0) { generatedQuestionRepository.countByDrug(any()) }
        }

        @Test
        fun `with no stored drug text the old fallback applies`() {
            cacheHolds(others = listOf("medlineplus:Heart Failure"))

            val question = generate(subtopic = "Heart Failure")

            assertThat(question.drug).isNull()
            assertThat(storedKeys()).containsExactly("medlineplus:Heart Failure")
            assertThat(system()).doesNotContain("it is the drug the client takes")
        }

        @Test
        fun `a failing content cache picks no drug`() {
            every { contentCacheRepository.findUnexpiredKeys(any(), any()) } throws RuntimeException("DB error")

            assertThat(generate().drug).isNull()
        }

        @Test
        fun `the drug is not part of the JSON a client receives`() {
            cacheHolds("metformin")

            val question = generate()
            val json = jacksonObjectMapper().writeValueAsString(question)

            assertThat(question.drug).isEqualTo("metformin")
            assertThat(jacksonObjectMapper().readTree(json).has("drug")).isFalse()
        }
    }

    @Nested
    inner class TextbookContent {

        private val reply = """{"stem":"Q","rationale":"R","ncjmmStep":"recognize_cues",
            "options":[{"id":"A","text":"A","isCorrect":true},{"id":"B","text":"B","isCorrect":false}]}"""

        @BeforeEach
        fun emptyCache() {
            every { rateLimitService.tryConsumeClaude(any()) } returns true
            every { contentCacheRepository.searchByKeyOrSource(any(), any()) } returns emptyList()
            every { contentCacheRepository.findUnexpiredKeys(any(), any()) } returns emptyList()
            every { contentCacheRepository.findByContentKeyIn(any()) } returns emptyList()
            mockClaude(reply)
        }

        private fun cacheHolds(key: String) {
            every { contentCacheRepository.findUnexpiredKeys(any(), any()) } answers {
                firstArg<List<String>>().filter { it == key }
            }
            every { contentCacheRepository.findByContentKeyIn(any()) } answers {
                firstArg<List<String>>().map {
                    ContentCache(
                        contentKey = it, source = it.substringBefore(':'), data = mapOf("text" to "stored text"),
                        expiresAt = Instant.now().plusSeconds(60)
                    )
                }
            }
        }

        private fun prompt(topic: String, subtopic: String? = null, type: String = "mc"): String {
            sentBodies.clear()
            // Only the prompt matters here: the canned reply would not pass as every type of question.
            runCatching { service.generateQuestion(topic, type, "medium", null, null, "user1", subtopic = subtopic) }
            val body = sentBodies.toList().single { kind(it) == "generation" }
            return ((body["messages"] as List<*>).single() as Map<*, *>)["content"] as String
        }

        /** The section each passage is labelled with, such as "management 3.4". */
        private fun sources(prompt: String): List<String> = Regex("""\[Source: (OpenRN [^\]]+)]""").findAll(prompt)
            .map { match ->
                val name = match.groupValues[1]
                sharedTextbooks.findCited(name)?.let { "${it.bookKey} ${it.title.substringBefore(' ')}" } ?: name
            }
            .toList()

        @Test
        fun `a sub-topic gets the passages the books map to it`() {
            val prompt = prompt("Management of Care", "Delegation")

            assertThat(sources(prompt)).containsExactly("management 3.4", "management 3.3")
            assertThat(prompt).contains("[Source: OpenRN Nursing Management and Professional Concepts 2e, 3.4 ")
        }

        @Test
        fun `a sub-topic the books don't cover gets no passage`() {
            assertThat(prompt("Physiological Adaptation", "Burns")).contains("No additional context available.")
        }

        @Test
        fun `with nothing stored, a category is grounded in one of its sub-topics`() {
            val mapped = sharedTextbooks.subtopics("Management of Care").map { subtopic ->
                sharedTextbooks.findPassages(topic = "Management of Care", subtopic = subtopic, limit = 2)
                    .map { "${it.chapter.bookKey} ${it.chapter.title.substringBefore(' ')}" }
            }

            val found = List(20) { sources(prompt("Management of Care")) }

            assertThat(found).allSatisfy { assertThat(mapped).contains(it) }
            assertThat(found.distinct()).hasSizeGreaterThan(1)
        }

        @Test
        fun `the textbooks are searched for the subject of the stored text`() {
            cacheHolds("fda_labels:metformin")

            val prompt = prompt("Pharmacological Therapies")

            assertThat(prompt).contains("stored text")
            assertThat(sources(prompt)).containsExactly("pharmacology 9.4", "healthalterations 7.5")
        }

        @Test
        fun `any other topic is searched for as it is`() {
            assertThat(sources(prompt("Metformin"))).contains("pharmacology 9.4")
        }

        @Test
        fun `a failing content cache still leaves the textbook passages`() {
            every { contentCacheRepository.findUnexpiredKeys(any(), any()) } throws RuntimeException("DB error")

            assertThat(sources(prompt("Management of Care"))).isNotEmpty
        }

        @Test
        fun `a select-all question also gets a practice scenario`() {
            val prompt = prompt("Management of Care", "Delegation", "sata")

            assertThat(sources(prompt)).hasSize(3)
            assertThat(prompt).contains("a practice scenario to take ideas from, not to copy")
        }

        @Test
        fun `a dosage question gets a worked calculation in place of one passage`() {
            val sources = sources(prompt("Pharmacological Therapies", "Insulin", "dosage"))

            assertThat(sources).hasSize(2)
            assertThat(sources[0]).isEqualTo("pharmacology 9.4")
            assertThat(sources[1]).startsWith("skills 5.")
        }

        @Test
        fun `the source must name the textbook section`() {
            prompt("topic")

            assertThat(sentBodies.toList().single { kind(it) == "generation" }["system"] as String)
                .contains("OpenRN Nursing Pharmacology 3e, 6.7 Cardiac Glycosides")
        }
    }
}
