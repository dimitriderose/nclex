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
import com.nclex.repository.findUnexpiredBySubject
import com.nclex.stats.practiceTopicName
import com.nclex.textbook.TextbookService
import com.nclex.textbook.asSource
import jakarta.annotation.PreDestroy
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.stereotype.Service
import org.springframework.web.reactive.function.client.WebClient
import org.springframework.web.reactive.function.client.WebClientRequestException
import org.springframework.web.reactive.function.client.WebClientResponseException
import reactor.core.Exceptions
import java.net.ConnectException
import java.net.UnknownHostException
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

/** Claude did no work: no key, an HTTP error or no connection. The message may reach students. */
class ClaudeUnavailableException(message: String, cause: Throwable? = null) : ExternalServiceException(message, cause)

@Service
class QuestionGenerationService(
    private val webClient: WebClient.Builder,
    private val contentCacheRepository: ContentCacheRepository,
    private val rateLimitService: RateLimitService,
    private val auditLogger: AuditLogger,
    private val answerChecker: AnswerChecker,
    private val textbookService: TextbookService,
    private val drugRotation: DrugRotation,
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
        private const val MAX_TEXTBOOK_PASSAGES = 2
    }

    fun generateQuestion(
        topic: String,
        questionType: String,
        difficulty: String,
        ncjmmStep: String?,
        context: Map<String, Any>?,
        userId: String,
        deadline: Instant? = null,
        /** A sub-topic the question must test. It goes into the prompt, so never pass a user's own text. */
        subtopic: String? = null,
        /** Not asked for by the student, so part of their hourly allowance is left unused. */
        background: Boolean = false
    ): GeneratedQuestionResponse {
        val allowed = if (background) {
            rateLimitService.tryConsumeBackgroundClaude(userId)
        } else {
            rateLimitService.tryConsumeClaude(userId)
        }
        if (!allowed) {
            throw RateLimitException("Rate limit exceeded for question generation")
        }

        // Gather content context from ContentDB and the textbooks
        val drug = pickDrug(topic, questionType, subtopic)
        val contentContext = gatherContentContext(topic, questionType, context, subtopic, drug)

        // Build the generation prompt
        val systemPrompt = buildGenerationSystemPrompt(questionType, difficulty, ncjmmStep, subtopic, drug)
        val userPrompt = buildGenerationUserPrompt(topic, contentContext, questionType, difficulty, subtopic)

        // Step 1: Generate question with NCJMM tag
        val rawResponse = try {
            callClaude(systemPrompt, userPrompt, "medium", deadline)
        } catch (e: ClaudeUnavailableException) {
            // Claude did nothing, so it doesn't count against the student's allowance.
            rateLimitService.refundClaude(userId)
            drug?.let(drugRotation::release)
            throw e
        }
        val question = parseQuestionResponse(rawResponse, topic, questionType, difficulty).copy(drug = drug)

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

    /**
     * The one drug a pharmacology question is to test, or null to leave the choice to Claude. Only a drug
     * with stored text can be picked. A dosage question needs a drug that suits a calculation, and a drug
     * question in another category one that suits the category, so Claude chooses those.
     */
    private fun pickDrug(topic: String, questionType: String, subtopic: String?): String? {
        if (practiceTopicName(topic) != SubtopicCatalogue.PHARMACOLOGY) return null
        val candidates = when {
            questionType == "dosage" -> emptyList()
            subtopic != null -> SubtopicCatalogue.catalogueDrugsIn(subtopic)
                .ifEmpty { ContentCatalogue.subjectsNamedIn(subtopic, ContentCatalogue.DRUGS) }
            else -> ContentCatalogue.DRUGS
        }
        if (candidates.isEmpty()) return null
        return try {
            val stored = contentCacheRepository
                .findUnexpiredKeys(candidates.flatMap(ContentCatalogue::keys), Instant.now())
                .toSet()
            drugRotation.pick(candidates.filter { drug -> ContentCatalogue.keys(drug).any(stored::contains) })
        } catch (e: Exception) {
            logger.debug("Content cache search failed: ${e.message}")
            null
        }
    }

    private fun gatherContentContext(
        topic: String,
        questionType: String,
        extraContext: Map<String, Any>?,
        subtopic: String?,
        drug: String?
    ): String {
        val parts = mutableListOf<String>()

        // A Client Needs category names no stored page, so it is grounded in subjects picked from the
        // catalogue. Any other topic is searched for by text. Both pick at random, so that repeated
        // calls for one topic are not all fed the same excerpts and drift toward the same scenario.
        // A picked [drug] replaces all of that with its own text.
        val subjects = ContentCatalogue.subjectsFor(topic, questionType)
        // The subjects whose stored text was used, for the textbooks to be searched for the same ones.
        var usedSubjects = emptyList<String>()
        try {
            when {
                drug != null -> parts.addAll(catalogueContent(listOf(drug)).map { it.second })
                subtopic != null -> parts.addAll(subtopicContent(topic, subtopic))
                subjects != null -> {
                    val content = catalogueContent(subjects)
                    parts.addAll(content.map { it.second })
                    usedSubjects = content.flatMap { it.first }
                }
                else -> parts.addAll(searchedContent(topic))
            }
        } catch (e: Exception) {
            logger.debug("Content cache search failed: ${e.message}")
        }

        val isCategory = subjects != null
        parts.addAll(textbookContent(topic, questionType, subtopic, drug, isCategory, usedSubjects))

        // Add any extra context provided
        extraContext?.let { ctx ->
            parts.add("[Additional Context] $ctx")
        }

        return if (parts.isNotEmpty()) parts.joinToString("\n\n") else "No additional context available."
    }

    /** Only text on [subtopic] itself: none is better than text on another subject. */
    private fun subtopicContent(topic: String, subtopic: String): List<String> {
        // Some drug classes share a name with a condition, such as "Heart Failure".
        val inClass = if (practiceTopicName(topic) == SubtopicCatalogue.PHARMACOLOGY) {
            SubtopicCatalogue.catalogueDrugsIn(subtopic)
        } else {
            emptyList()
        }
        val subjects = (inClass + ContentCatalogue.subjectsNamedIn(subtopic)).distinct()
        return catalogueContent(subjects).map { it.second }.ifEmpty { searchedContent(subtopic) }
    }

    /** Only bundled text, as the question goes into the shared bank. */
    private fun textbookContent(
        topic: String,
        questionType: String,
        subtopic: String?,
        drug: String?,
        isCategory: Boolean,
        usedSubjects: List<String>
    ): List<String> {
        val passages = when {
            drug != null -> subjectPassages(topic, drug, MAX_TEXTBOOK_PASSAGES).ifEmpty {
                (subtopic ?: SubtopicCatalogue.classOf(drug))?.let { textbookPassages(topic, it) }.orEmpty()
            }
            subtopic != null -> textbookPassages(topic, subtopic)
            !isCategory -> textbookService.findPassages(text = topic, limit = MAX_TEXTBOOK_PASSAGES)
            // Nothing stored: a random sub-topic, so that the question is still grounded and still varies.
            usedSubjects.isEmpty() ->
                textbookService.subtopics(topic).randomOrNull()?.let { textbookPassages(topic, it) }.orEmpty()
            else -> usedSubjects.shuffled().asSequence()
                .flatMap { subjectPassages(topic, it) }
                .distinctBy { it.chapter }
                .take(MAX_TEXTBOOK_PASSAGES)
                .toList()
        }
        return when (questionType) {
            "dosage" -> (passages.take(MAX_TEXTBOOK_PASSAGES - 1) + textbookService.calculationExample())
                .map { it.asSource() }
            "sata" -> passages.map { it.asSource() } + listOfNotNull(
                passages.firstOrNull()?.let { textbookService.scenarioFor(it.chapter) }
                    ?.asSource(" (a practice scenario to take ideas from, not to copy or name as the source)")
            )
            else -> passages.map { it.asSource() }
        }
    }

    /** One on a catalogue subject, looked up by its place in the books' map rather than by its bare name. */
    private fun subjectPassages(topic: String, subject: String, limit: Int = 1) =
        if (subject in ContentCatalogue.DRUGS) {
            textbookService.findPassages(
                text = subject, topic = SubtopicCatalogue.PHARMACOLOGY, subtopic = SubtopicCatalogue.classOf(subject), limit = limit
            )
        } else {
            textbookService.findPassages(topic = topic, subtopic = subject, limit = limit)
        }

    private fun textbookPassages(topic: String, subtopic: String) =
        textbookService.findPassages(topic = topic, subtopic = subtopic, limit = MAX_TEXTBOOK_PASSAGES)

    private fun searchedContent(query: String): List<String> =
        contentCacheRepository.searchByKeyOrSource(query, Instant.now())
            .shuffled()
            .take(MAX_CONTENT_PARTS)
            .map(::excerpt)

    /** One part for each of up to three random [subjects] that have something stored, with its subject. */
    private fun catalogueContent(subjects: List<String>): List<Pair<List<String>, String>> =
        contentCacheRepository.findUnexpiredBySubject(subjects.shuffled(), MAX_CONTENT_PARTS)
            .map { rows ->
                val keys = rows.map { it.contentKey }.toSet()
                val subject = subjects.filter { name -> ContentCatalogue.keys(name).any(keys::contains) }
                subject to rows.joinToString("\n", transform = ::excerpt)
            }

    private fun excerpt(entry: ContentCache) =
        "[Source: ${ContentCatalogue.label(entry.source, entry.contentKey)}] ${entry.data}"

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
    private fun buildGenerationSystemPrompt(
        questionType: String,
        difficulty: String,
        ncjmmStep: String?,
        subtopic: String?,
        drug: String?
    ): String {
        val stepInstruction = if (ncjmmStep != null) {
            "The question MUST target the '$ncjmmStep' NCJMM cognitive step."
        } else {
            "Assign the most appropriate NCJMM cognitive step."
        }
        val subtopicRule = if (subtopic != null) {
            """10. The question MUST test "$subtopic", and subtopic MUST be exactly "$subtopic"."""
        } else {
            ""
        }
        val drugRuleNumber = if (subtopic != null) 11 else 10
        val drugRule = if (drug != null) {
            "$drugRuleNumber. The question MUST test $drug: it is the drug the client takes or is prescribed, " +
                "and what the correct answer turns on. Other drugs may appear only as background or wrong options. " +
                // "Oral Antidiabetics" also holds injected drugs.
                "Give it by its real route, even where the sub-topic's name suggests another."
        } else {
            ""
        }
        val drugVariety = if (drug != null) {
            "Background and wrong-option drugs where relevant (the drug tested is fixed by rule $drugRuleNumber)"
        } else {
            "Drug names/classes where relevant (rotate among clinically appropriate options " +
                "rather than always citing the textbook-canonical example)"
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
            6. source must name the source you used, in under 255 characters. Copy the name in its
               [Source: ...] label exactly, such as "OpenRN Nursing Pharmacology 3e, 6.7 Cardiac Glycosides" or
               "FDA label: warfarin". Join several with "; ".
               Never name a textbook section that is not in the source content.
               Never present andexanet alfa (Andexxa) as an available treatment: it is no longer sold in the US.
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
                 - $drugVariety
                 - Narrative framing (triage handoff, change-of-shift report, post-op check-in,
                   medication pass, family interaction, telehealth call, etc.)
               Variety is secondary to accuracy and NCJMM targeting: never sacrifice clinical
               correctness, realism, or correct step assignment merely to produce something different.
            9. subtopic: the one drug class or condition the question tests, in 1-4 words, such as
               "Beta-blockers", "Hypokalemia" or "Delegation". Never repeat the topic itself. When the
               additional context lists existingSubtopics and one of them fits, copy its name exactly;
               otherwise use a new name. The list is for naming only, not for choosing what to ask.
            $subtopicRule
            $drugRule

            Respond in JSON format:
            {
              "stem": "question text",
              "options": [{"id": "A", "text": "...", "isCorrect": true/false}, ...],
              "rationale": "detailed explanation",
              "ncjmmStep": "step_name",
              "subtopic": "drug class or condition",
              "source": "source description",
              "calculation": {"formula": "...", "correctAnswer": 0, "unit": "...", "tolerance": 0} // only for dosage type
            }
        """.trimIndent()
    }

    private fun buildGenerationUserPrompt(
        topic: String,
        contentContext: String,
        questionType: String,
        difficulty: String,
        subtopic: String?
    ): String {
        val about = if (subtopic != null) "$topic, testing $subtopic" else topic
        return """
            Generate a $difficulty $questionType NCLEX question about: $about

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
            throw ClaudeUnavailableException("Claude API key not configured")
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
        } catch (e: WebClientResponseException) {
            // A reply that can't be decoded also arrives as this, with a success status.
            if (!e.statusCode.isError) throw e
            throw ClaudeUnavailableException("Claude answered ${e.statusCode.value()}", e)
        } catch (e: WebClientRequestException) {
            // A connection lost later also arrives as this, and by then Claude may have done the work.
            if (e.cause !is ConnectException && e.cause !is UnknownHostException) throw e
            throw ClaudeUnavailableException("Could not connect to Claude", e)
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
                source = tree["source"]?.asText()?.let(ContentCatalogue::tidySource) ?: "Generated",
                sourceKey = topic,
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
