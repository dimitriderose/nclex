package com.nclex.voice

import com.nclex.claude.claudeReplyText
import com.nclex.claude.claudeRequestBody
import com.nclex.config.RateLimitService
import com.nclex.content.ContentCatalogue
import com.nclex.exception.ExternalServiceException
import com.nclex.exception.RateLimitException
import com.nclex.repository.ContentCacheRepository
import com.nclex.repository.findUnexpiredBySubject
import jakarta.servlet.http.HttpServletRequest
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*
import org.springframework.web.reactive.function.client.WebClient

@RestController
@RequestMapping("/api/voice")
class VoiceAssistantController(
    private val webClient: WebClient.Builder,
    private val contentCacheRepository: ContentCacheRepository,
    private val rateLimitService: RateLimitService,
    @Value("\${nclex.claude.api-key:}") private val apiKey: String,
    @Value("\${nclex.claude.api-url:https://api.anthropic.com/v1/messages}") private val apiUrl: String,
    @Value("\${nclex.claude.models.voice}") private val model: String
) {
    private val logger = LoggerFactory.getLogger(javaClass)

    companion object {
        private const val OFF_TOPIC_REPLY =
            "I'm focused on helping you study for the NCLEX. Could you ask me a nursing or clinical question instead?"
        private const val BLANK_QUESTION_REPLY = "Sorry, I didn't catch that. Could you ask your question again?"
    }

    @PostMapping("/ask")
    fun ask(
        @RequestBody body: VoiceRequest,
        request: HttpServletRequest
    ): ResponseEntity<VoiceResponse> {
        val userId = request.getAttribute("userId")?.toString()
            ?: throw IllegalStateException("Missing userId")

        // Checked first so a failed speech capture doesn't use up the rate limit
        if (body.question.isBlank()) {
            return ResponseEntity.ok(VoiceResponse(answer = BLANK_QUESTION_REPLY, source = null, withheld = false))
        }

        if (!rateLimitService.tryConsumeClaude(userId)) {
            throw RateLimitException("Rate limit exceeded")
        }

        // Answer withholding during active questions
        if (body.isQuestionActive) {
            val mightRevealAnswer = containsAnswerRequest(body.question)
            if (mightRevealAnswer) {
                return ResponseEntity.ok(VoiceResponse(
                    answer = "I can't give you the answer while you're working on a question. Try your best, and I'll explain the rationale after you submit!",
                    source = null,
                    withheld = true
                ))
            }
        }

        // Search ContentDB for grounding context
        val context = searchContentForContext(body.question)

        val systemPrompt = """
            You are an NCLEX study voice assistant. You help nursing students prepare for the NCLEX exam.
            
            Rules:
            1. Answer anything a nursing student might ask while preparing: drugs, conditions, labs, procedures, NCLEX strategy, and follow-ups to earlier messages. Questions come from speech recognition and may be misheard, so give the benefit of the doubt. Only if a question is clearly unrelated, reply with exactly this sentence and nothing else: "$OFF_TOPIC_REPLY"
            2. Cite your sources when referencing specific content
            3. Keep responses concise (2-3 sentences for voice) but accurate
            4. If a question is active, do NOT reveal answers
            5. Use the provided content context to ground your responses
            
            Available content context:
            $context
        """.trimIndent()

        // The API also accepts role "system" here, which would let a caller override the rules above
        val conversationMessages = body.conversationHistory.filter { it["role"] in listOf("user", "assistant") }.map {
            mapOf("role" to it["role"], "content" to it["content"])
        }.toMutableList()
        conversationMessages.add(mapOf("role" to "user", "content" to body.question))

        return try {
            val answer = callClaude(systemPrompt, conversationMessages)
            // An off-topic refusal used none of the content
            val source = if (answer.trim() != OFF_TOPIC_REPLY && context.contains("[Source:")) {
                context.substringAfter("[Source: ").substringBefore("]").takeIf { it.isNotBlank() }
            } else null

            ResponseEntity.ok(VoiceResponse(
                answer = answer,
                source = source,
                withheld = false
            ))
        } catch (e: Exception) {
            logger.error("Voice assistant error: ${e.message}")
            ResponseEntity.ok(VoiceResponse(
                answer = "I'm having trouble processing that right now. Could you try rephrasing?",
                source = null,
                withheld = false
            ))
        }
    }

    private fun containsAnswerRequest(question: String): Boolean {
        val lower = question.lowercase()
        return lower.contains("what is the answer") ||
            lower.contains("tell me the answer") ||
            lower.contains("which option") ||
            lower.contains("correct answer") ||
            lower.contains("is it a, b, c") ||
            lower.contains("what should i pick")
    }

    private fun searchContentForContext(question: String): String {
        return try {
            val subjects = ContentCatalogue.subjectsNamedIn(question)
            val results = contentCacheRepository.findUnexpiredBySubject(subjects, 3).flatten().map { entry ->
                // Every field, each cut short: jsonb keeps no useful order to pick the first few by.
                val fields = entry.data.entries.joinToString("; ") { "${it.key}: ${it.value.toString().take(600)}" }
                "[Source: ${entry.source}/${entry.contentKey}] $fields"
            }
            if (results.isEmpty()) "No specific content found in database."
            else results.joinToString("\n")
        } catch (e: Exception) {
            "Content search unavailable."
        }
    }

    private fun callClaude(systemPrompt: String, messages: List<Map<String, Any?>>): String {
        if (apiKey.isBlank()) throw ExternalServiceException("Claude API key not configured")

        // Low effort: a spoken reply has to be quick, and the prompt already limits its length
        val requestBody = claudeRequestBody(
            model = model,
            maxTokens = 4096,
            system = systemPrompt,
            messages = messages,
            effort = "low"
        )

        val response = webClient.build()
            .post().uri(apiUrl)
            .header("x-api-key", apiKey)
            .header("anthropic-version", "2023-06-01")
            .header("Content-Type", "application/json")
            .bodyValue(requestBody)
            .retrieve()
            .bodyToMono(Map::class.java)
            .block() ?: throw ExternalServiceException("Empty response")

        return claudeReplyText(response)
    }
}

data class VoiceRequest(
    val question: String,
    val isQuestionActive: Boolean = false,
    val conversationHistory: List<Map<String, Any>> = emptyList()
)

data class VoiceResponse(
    val answer: String,
    val source: String?,
    val withheld: Boolean
)
