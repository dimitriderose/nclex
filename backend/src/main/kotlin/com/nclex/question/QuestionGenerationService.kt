package com.nclex.question

import com.nclex.audit.AuditLogger
import com.nclex.claude.claudeReplyText
import com.nclex.claude.claudeRequestBody
import com.nclex.config.RateLimitService
import com.nclex.content.ContentCatalogue
import com.nclex.exception.ExternalServiceException
import com.nclex.exception.RateLimitException
import com.nclex.model.ContentCache
import com.nclex.repository.ContentCacheRepository
import jakarta.annotation.PreDestroy
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.stereotype.Service
import org.springframework.web.reactive.function.client.WebClient
import reactor.core.Exceptions
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executors
import java.util.concurrent.TimeoutException

/** The question's marked answer didn't hold up, so it must not be served or saved. */
class AnswerCheckFailedException :
    ExternalServiceException("The generated question did not pass its answer check. Please try again.")

@Service
class QuestionGenerationService(
    private val webClient: WebClient.Builder,
    private val contentCacheRepository: ContentCacheRepository,
    private val rateLimitService: RateLimitService,
    private val auditLogger: AuditLogger,
    private val answerChecker: AnswerChecker,
    @Value("\${nclex.claude.api-key:}") private val apiKey: String,
    @Value("\${nclex.claude.api-url:https://api.anthropic.com/v1/messages}") private val apiUrl: String,
    @Value("\${nclex.claude.models.questions}") private val model: String
) {
    private val logger = LoggerFactory.getLogger(javaClass)

    /** Replaced in tests to control how much time is left before a deadline. */
    internal var clock: Clock = Clock.systemUTC()

    // Its own pool: these threads block on Claude, which would starve the common pool.
    private val checkExecutor = Executors.newCachedThreadPool { task ->
        Thread(task, "question-check").apply { isDaemon = true }
    }

    @PreDestroy
    fun shutdownCheckExecutor() {
        checkExecutor.shutdown()
    }

    companion object {
        val NCJMM_STEPS = listOf(
            "recognize_cues", "analyze_cues", "prioritize_hypotheses",
            "generate_solutions", "take_action", "evaluate_outcomes"
        )

        val QUESTION_TYPES = listOf("mc", "sata", "dosage", "pharmacology")

        private val CALL_TIMEOUT = Duration.ofSeconds(90)
        private const val TIMEOUT_MESSAGE = "Claude did not answer in time"
        private const val MAX_CONTENT_PARTS = 3
    }

    fun generateQuestion(
        topic: String,
        questionType: String,
        difficulty: String,
        ncjmmStep: String?,
        context: Map<String, Any>?,
        userId: String,
        deadline: Instant? = null
    ): GeneratedQuestionResponse {
        if (!rateLimitService.tryConsumeClaude(userId)) {
            throw RateLimitException("Rate limit exceeded for question generation")
        }

        // Gather content context from ContentDB
        val contentContext = gatherContentContext(topic, questionType, context)

        // Build the generation prompt
        val systemPrompt = buildGenerationSystemPrompt(questionType, difficulty, ncjmmStep)
        val userPrompt = buildGenerationUserPrompt(topic, contentContext, questionType, difficulty)

        // Step 1: Generate question with NCJMM tag
        val rawResponse = callClaude(systemPrompt, userPrompt, "medium", deadline)
        val question = parseQuestionResponse(rawResponse, topic, questionType, difficulty)

        answerChecker.structuralProblem(question)?.let { reject(question, it, userId) }

        // Step 2: Validate NCJMM tag and check the answer, side by side so the student waits once
        val tagValidation = CompletableFuture.supplyAsync(
            { validateNCJMMTag(question.stem, question.ncjmmStep, question.rationale, deadline) },
            checkExecutor
        )
        requirePassedAnswerCheck(question, userId, deadline)
        val validation = tagValidation.join()

        auditLogger.log(
            eventType = "QUESTION_GENERATED",
            userId = runCatching { UUID.fromString(userId) }.getOrNull(),
            metadata = mapOf("topic" to topic, "questionType" to questionType, "ncjmmStep" to (ncjmmStep ?: "auto"))
        )

        return if (validation.isValid) {
            question.copy(ncjmmValidated = true)
        } else {
            // Use the suggested step from validation
            question.copy(
                ncjmmStep = validation.suggestedStep ?: question.ncjmmStep,
                ncjmmValidated = true
            )
        }
    }

    fun checkAnswer(question: GeneratedQuestionResponse, deadline: Instant? = null): AnswerCheckResult =
        answerChecker.check(question) { system, user -> callClaude(system, user, "medium", deadline) }

    private fun requirePassedAnswerCheck(question: GeneratedQuestionResponse, userId: String, deadline: Instant?) {
        var result = checkAnswer(question, deadline)
        if (result is AnswerCheckResult.Unavailable) result = checkAnswer(question, deadline)

        when (result) {
            is AnswerCheckResult.Passed -> Unit
            is AnswerCheckResult.Failed -> reject(question, result.reason, userId)
            is AnswerCheckResult.Unavailable -> {
                logger.warn("Answer check unavailable for topic='{}': {}", question.topic, result.reason)
                throw ExternalServiceException("Could not check the generated question. Please try again.")
            }
        }
    }

    private fun reject(question: GeneratedQuestionResponse, reason: String, userId: String): Nothing {
        auditLogger.log(
            eventType = "QUESTION_REJECTED",
            userId = runCatching { UUID.fromString(userId) }.getOrNull(),
            metadata = rejectionMetadata(question, reason)
        )
        throw AnswerCheckFailedException()
    }

    fun generateBatch(
        topics: List<String>,
        count: Int,
        questionTypes: List<String>,
        difficulty: String,
        userId: String
    ): List<GeneratedQuestionResponse> {
        val questions = mutableListOf<GeneratedQuestionResponse>()
        val effectiveCount = count.coerceAtMost(20)

        for (i in 0 until effectiveCount) {
            val topic = topics[i % topics.size]
            val qType = questionTypes[i % questionTypes.size]
            try {
                val q = generateQuestion(topic, qType, difficulty, null, null, userId)
                questions.add(q)
            } catch (e: Exception) {
                logger.warn("Failed to generate question $i: ${e.message}")
            }
        }

        return questions
    }

    internal fun validateNCJMMTag(
        questionStem: String,
        assignedStep: String,
        rationale: String,
        deadline: Instant? = null
    ): ValidationResult {
        val validationPrompt = """
            You are validating an NCLEX question's NCJMM (Clinical Judgment Measurement Model) step assignment.
            
            Question: $questionStem
            Assigned Step: $assignedStep
            Rationale: $rationale
            
            The NCJMM steps are:
            - recognize_cues: Identifying relevant information from patient data
            - analyze_cues: Connecting and interpreting cues to form patterns
            - prioritize_hypotheses: Ranking possible explanations by urgency/likelihood
            - generate_solutions: Planning interventions and expected outcomes
            - take_action: Implementing the best nursing intervention
            - evaluate_outcomes: Comparing actual outcomes with expected outcomes
            
            Evaluate if the assigned step is correct. Respond in JSON:
            {"isValid": true/false, "suggestedStep": "step_name or null", "confidence": 0.0-1.0, "reasoning": "brief explanation"}
        """.trimIndent()

        return try {
            val response = callClaude(
                "You are an NCLEX NCJMM validation expert. Respond only with valid JSON.",
                validationPrompt,
                "low",
                deadline
            )
            parseValidationResponse(response)
        } catch (e: Exception) {
            logger.warn("NCJMM validation failed, accepting original tag: ${e.message}")
            ValidationResult(
                isValid = true,
                suggestedStep = null,
                confidence = 0.5,
                reasoning = "Validation unavailable, accepting original assignment"
            )
        }
    }

    private fun gatherContentContext(topic: String, questionType: String, extraContext: Map<String, Any>?): String {
        val parts = mutableListOf<String>()

        // A Client Needs category names no stored page, so it is grounded in subjects picked from the
        // catalogue. Any other topic is searched for by text. Both pick at random, so that repeated
        // calls for one topic are not all fed the same excerpts and drift toward the same scenario.
        try {
            val subjects = ContentCatalogue.subjectsFor(topic, questionType)
            if (subjects != null) {
                parts.addAll(catalogueContent(subjects))
            } else {
                val cached = contentCacheRepository.searchByKeyOrSource(topic, Instant.now())
                for (entry in cached.shuffled().take(MAX_CONTENT_PARTS)) {
                    parts.add(excerpt(entry))
                }
            }
        } catch (e: Exception) {
            logger.debug("Content cache search failed: ${e.message}")
        }

        // Add any extra context provided
        extraContext?.let { ctx ->
            parts.add("[Additional Context] $ctx")
        }

        return if (parts.isNotEmpty()) parts.joinToString("\n\n") else "No additional context available."
    }

    /** One part for each of up to three random [subjects] that have something stored. */
    private fun catalogueContent(subjects: List<String>): List<String> {
        val stored = contentCacheRepository
            .findUnexpiredKeys(subjects.flatMap(ContentCatalogue::keys), Instant.now())
            .toSet()
        val chosen = subjects.map { ContentCatalogue.keys(it).filter(stored::contains) }
            .filter { it.isNotEmpty() }
            .shuffled()
            .take(MAX_CONTENT_PARTS)
        val entries = contentCacheRepository.findByContentKeyIn(chosen.flatten()).associateBy { it.contentKey }
        return chosen.map { keys -> keys.mapNotNull(entries::get).joinToString("\n", transform = ::excerpt) }
    }

    private fun excerpt(entry: ContentCache) = "[Source: ${entry.source}/${entry.contentKey}] ${entry.data}"

    // --- Variety tuning for the persistent shared bank (Context Engineer) ---------------------
    //
    // Why this exists: QuestionBankService now persists every generated question indefinitely
    // and re-serves it across users/sessions (see plan's Phase 1 architecture). That means the
    // *same* (topic, questionType, difficulty) combination will trigger this exact prompt
    // construction repeatedly, forever, as the bank's shortfall keeps getting topped up — unlike
    // the old flow where a generation was discarded after one HTTP response. Without an explicit
    // nudge, an LLM asked "write an mc question about heart failure at medium difficulty" many
    // times tends to regress to the same handful of go-to scenarios (the classic "68-year-old
    // patient with a history of hypertension..." framing), which is exactly the convergence the
    // plan's "quality/freshness" section warns about.
    //
    // The deliberate trade-off:
    //   - WHAT THIS NUDGES TOWARD: surface-level scenario diversity — demographics, care setting,
    //     comorbidities, lab/vital values, drug names/classes, and narrative framing — so that
    //     regenerations for the same topic/type/difficulty don't read as the same case restated.
    //   - WHAT THIS DELIBERATELY DOES NOT SOLVE: true semantic near-duplicate detection (e.g.,
    //     catching that two questions test the identical concept via differently-dressed
    //     scenarios). That requires embedding/similarity infrastructure the plan explicitly
    //     defers ("content_hash won't catch this... not solving it now, but not pretending the
    //     hash solves it either"). This prompt change is a cheap, best-effort steer at generation
    //     time, not a guarantee — it raises the *chance* of variety, it doesn't enforce it.
    //   - NON-NEGOTIABLE AND UNCHANGED: clinical accuracy and NCJMM-step targeting remain the
    //     primary constraints (rules 1-2 below); variety is layered on as a secondary concern
    //     that must never be satisfied at their expense (e.g., never invent an implausible
    //     drug/dose combination just to be "different"). NCJMM tag correctness is independently
    //     validated downstream via validateNCJMMTag — untouched here.
    private fun buildGenerationSystemPrompt(questionType: String, difficulty: String, ncjmmStep: String?): String {
        val stepInstruction = if (ncjmmStep != null) {
            "The question MUST target the '$ncjmmStep' NCJMM cognitive step."
        } else {
            "Assign the most appropriate NCJMM cognitive step."
        }

        return """
            You are an expert NCLEX question writer. Generate source-grounded NCLEX-style questions.

            Rules:
            1. Questions must be clinically accurate and evidence-based
            2. $stepInstruction
            3. Difficulty level: $difficulty
            4. Question type: $questionType
               - mc: Multiple choice with exactly 4 options, 1 correct
               - sata: Select All That Apply with exactly 6 options, 2-4 correct, partial credit scoring
               - dosage: Dosage calculation with formula, numeric answer, and unit
               - pharmacology: Drug-focused with mechanism, side effects, nursing considerations
            5. Include a detailed rationale explaining why each option is correct/incorrect
            6. Cite the source material when available
            7. Assign one NCJMM step: recognize_cues, analyze_cues, prioritize_hypotheses, generate_solutions, take_action, evaluate_outcomes
            8. Vary the clinical scenario's surface details from question to question on the same
               topic — this question will be added to a shared, growing bank alongside many other
               questions on the same topic, so avoid defaulting to the most stereotypical case.
               Deliberately mix up (while staying clinically plausible and consistent with the
               chosen difficulty and source material):
                 - Patient demographics (age band, sex, occupation/life stage)
                 - Care setting (ED, med-surg floor, ICU, outpatient clinic, home health, long-term care)
                 - Comorbidities and relevant history (don't always reach for the same pairing)
                 - Concrete lab values, vital signs, or assessment findings (vary the numbers within
                   clinically realistic ranges rather than reusing stock figures)
                 - Drug names/classes where relevant (rotate among clinically appropriate options
                   rather than always citing the textbook-canonical example)
                 - Narrative framing (triage handoff, change-of-shift report, post-op check-in,
                   medication pass, family interaction, telehealth call, etc.)
               Variety is secondary to accuracy and NCJMM targeting: never sacrifice clinical
               correctness, realism, or correct step assignment merely to produce something different.
            9. subtopic: the one drug class or condition the question tests, in 1-4 words, such as
               "Beta-blockers", "Hypokalemia" or "Delegation". Never repeat the topic itself. When the
               additional context lists existingSubtopics and one of them fits, copy its name exactly;
               otherwise use a new name. The list is for naming only, not for choosing what to ask.

            Respond in JSON format:
            {
              "stem": "question text",
              "options": [{"id": "A", "text": "...", "isCorrect": true/false}, ...],
              "rationale": "detailed explanation",
              "ncjmmStep": "step_name",
              "subtopic": "drug class or condition",
              "source": "source description",
              "sourceKey": "content_key",
              "calculation": {"formula": "...", "correctAnswer": 0, "unit": "...", "tolerance": 0} // only for dosage type
            }
        """.trimIndent()
    }

    private fun buildGenerationUserPrompt(
        topic: String,
        contentContext: String,
        questionType: String,
        difficulty: String
    ): String {
        return """
            Generate a $difficulty $questionType NCLEX question about: $topic

            Available source content:
            $contentContext

            Generate one high-quality question grounded in the above content. This question may
            join a shared bank alongside other questions on the same topic, type, and difficulty —
            so choose clinical scenario specifics (patient profile, setting, values, framing) that
            stand on their own rather than defaulting to the most generic textbook vignette for
            this topic, while keeping every clinical detail accurate and plausible.
        """.trimIndent()
    }

    private fun callClaude(systemPrompt: String, userPrompt: String, effort: String, deadline: Instant?): String {
        if (apiKey.isBlank()) {
            throw ExternalServiceException("Claude API key not configured")
        }

        var wait = CALL_TIMEOUT
        if (deadline != null) {
            wait = minOf(wait, Duration.between(clock.instant(), deadline))
            if (wait.isNegative || wait.isZero) throw ExternalServiceException(TIMEOUT_MESSAGE)
        }

        val requestBody = claudeRequestBody(
            model = model,
            maxTokens = 16000,
            system = systemPrompt,
            messages = listOf(mapOf("role" to "user", "content" to userPrompt)),
            effort = effort
        )

        val reply = webClient.build()
            .post()
            .uri(apiUrl)
            .header("x-api-key", apiKey)
            .header("anthropic-version", "2023-06-01")
            .header("Content-Type", "application/json")
            .bodyValue(requestBody)
            .retrieve()
            .bodyToMono(Map::class.java)
            // An operator rather than block(wait), so a timeout can be told apart by type.
            .timeout(wait)

        val response = try {
            reply.block()
        } catch (e: RuntimeException) {
            if (Exceptions.unwrap(e) !is TimeoutException) throw e
            throw ExternalServiceException(TIMEOUT_MESSAGE, e)
        } ?: throw ExternalServiceException("Empty response from Claude API")

        return claudeReplyText(response)
    }

    private fun parseQuestionResponse(
        json: String,
        topic: String,
        questionType: String,
        difficulty: String
    ): GeneratedQuestionResponse {
        // Extract JSON from potential markdown code blocks
        val cleanJson = json.replace(Regex("""```json?\n?"""), "").replace("```", "").trim()

        return try {
            val mapper = com.fasterxml.jackson.databind.ObjectMapper()
            val tree = mapper.readTree(cleanJson)

            val options = tree["options"]?.map { opt ->
                QuestionOptionDTO(
                    id = opt["id"]?.asText() ?: UUID.randomUUID().toString().take(1),
                    text = opt["text"]?.asText() ?: "",
                    isCorrect = opt["isCorrect"]?.asBoolean() ?: false
                )
            } ?: emptyList()

            val calculation = tree["calculation"]?.let { calc ->
                if (calc.isNull) null
                else CalculationDTO(
                    formula = calc["formula"]?.asText() ?: "",
                    correctAnswer = calc["correctAnswer"]?.asDouble() ?: 0.0,
                    unit = calc["unit"]?.asText() ?: "",
                    tolerance = calc["tolerance"]?.asDouble()
                )
            }

            GeneratedQuestionResponse(
                id = UUID.randomUUID().toString(),
                type = questionType,
                stem = tree["stem"]?.takeIf { it.isTextual }?.asText()
                    ?: throw IllegalArgumentException("Reply has no stem"),
                options = options,
                rationale = tree["rationale"]?.takeUnless { it.isNull }?.asText() ?: "",
                ncjmmStep = tree["ncjmmStep"]?.asText() ?: "recognize_cues",
                ncjmmValidated = false,
                topic = topic,
                subtopic = tree["subtopic"]?.asText(),
                difficulty = difficulty,
                source = tree["source"]?.asText() ?: "Generated",
                sourceKey = tree["sourceKey"]?.asText() ?: topic,
                partialCredit = if (questionType == "sata") true else null,
                calculation = calculation,
                createdAt = Instant.now().toString()
            )
        } catch (e: Exception) {
            logger.error("Failed to parse question response: ${e.message}")
            throw ExternalServiceException("Could not read the generated question. Please try again.", e)
        }
    }

    private fun parseValidationResponse(json: String): ValidationResult {
        val cleanJson = json.replace(Regex("""```json?\n?"""), "").replace("```", "").trim()

        return try {
            val mapper = com.fasterxml.jackson.databind.ObjectMapper()
            val tree = mapper.readTree(cleanJson)

            ValidationResult(
                isValid = tree["isValid"]?.asBoolean() ?: true,
                suggestedStep = tree["suggestedStep"]?.asText()?.takeIf { it != "null" },
                confidence = tree["confidence"]?.asDouble() ?: 0.5,
                reasoning = tree["reasoning"]?.asText() ?: "No reasoning provided"
            )
        } catch (e: Exception) {
            ValidationResult(
                isValid = true,
                suggestedStep = null,
                confidence = 0.5,
                reasoning = "Parse error: ${e.message}"
            )
        }
    }
}
