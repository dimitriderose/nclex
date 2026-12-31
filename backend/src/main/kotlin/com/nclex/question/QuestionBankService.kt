package com.nclex.question

import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.exception.RateLimitException
import com.nclex.exception.ValidationException
import com.nclex.model.GeneratedQuestion
import com.nclex.repository.GeneratedQuestionRepository
import com.nclex.repository.QuestionAttemptRepository
import com.nclex.stats.ReadinessScoreService
import com.nclex.stats.practiceTopicName
import com.nclex.stats.topicNames
import org.slf4j.LoggerFactory
import org.springframework.data.domain.PageRequest
import org.springframework.data.domain.Pageable
import org.springframework.stereotype.Component
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.security.MessageDigest
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.util.UUID

/** What a student narrowed practice to. Null means no restriction. */
data class QuestionFocus(val ncjmmStep: String? = null, val subtopic: String? = null) {
    fun matches(question: GeneratedQuestionResponse): Boolean =
        (ncjmmStep == null || question.ncjmmStep == ncjmmStep) &&
            (subtopic == null || question.subtopic?.let(::subtopicKey) == subtopicKey(subtopic))
}

/**
 * Orchestration layer in front of [QuestionGenerationService] (Architect-corrected service
 * boundary: the bank wraps generation, not the other way around — see plan's "Service boundary").
 *
 * Bank-first flow per request:
 *   1. Look up rows the user hasn't attempted yet (capped at ~70% of the requested count —
 *      the "quality/freshness" safeguard that keeps the long tail growing rather than letting
 *      the pool converge on "the same handful of questions per topic").
 *   2. Generate the shortfall fresh via [QuestionGenerationService].
 *   3. Persist newly generated questions (dedup-on-insert via [GeneratedQuestionRepository.insertIfAbsent]).
 *   4. Bump usage_count/last_used_at for served bank rows in one atomic statement.
 *
 * Deliberately NOT @Transactional at this level (Architect finding, "Transaction boundaries"):
 * generateQuestion() makes a multi-second blocking webClient.block() call; wrapping that in a
 * transaction would hold a DB connection for the duration of an LLM round trip under concurrent
 * batch load (count up to 20). Persistence is delegated to [QuestionBankPersistence], a separate
 * collaborator bean with its own short @Transactional methods — see that class for why a
 * same-class `this.method()` call wouldn't have worked.
 */
@Service
class QuestionBankService(
    private val generatedQuestionRepository: GeneratedQuestionRepository,
    private val questionGenerationService: QuestionGenerationService,
    private val persistence: QuestionBankPersistence,
    private val questionAttemptRepository: QuestionAttemptRepository,
    private val drugRotation: DrugRotation
) {
    private val logger = LoggerFactory.getLogger(javaClass)
    private val mapper = ObjectMapper()

    /** Replaced in tests to control how much time is left before a deadline. */
    internal var clock: Clock = Clock.systemUTC()

    companion object {
        /** How long one request may take; nginx drops it at 120s. */
        val REQUEST_TIME_BUDGET: Duration = Duration.ofSeconds(110)

        /** Less time than this is not enough to generate and check a question. */
        private val MIN_TIME_TO_GENERATE = Duration.ofSeconds(50)

        // Quality/freshness safeguard (Architect finding): cap how much of a batch can be
        // bank-sourced so high-traffic topics keep generating fresh variety instead of
        // converging on "the same handful of questions" — see plan's "Quality/freshness".
        const val MAX_BANK_FRACTION = 0.7

        /** Asks for questions from any of the practice categories. Never stored as a topic. */
        const val ANY_TOPIC = "Any topic"

        private val CATEGORIES = ReadinessScoreService.NCLEX_WEIGHTS.keys.map(::practiceTopicName)

        private fun categoriesFor(topic: String) = if (topic == ANY_TOPIC) CATEGORIES else listOf(topic)

        /** The names to look under in the bank. A practice category includes what exams saved for it. */
        private fun bankTopicsFor(topic: String) =
            categoriesFor(topic).flatMap { if (it in CATEGORIES) topicNames(it) else listOf(it) }

        /** How many existing sub-topic names the generator is offered for reuse. */
        private const val MAX_KNOWN_SUBTOPICS = 40
        private const val MAX_SUBTOPIC_LENGTH = 100
        private const val MAX_NCJMM_STEP_LENGTH = 100
        private const val MAX_SOURCE_LENGTH = 255
    }

    /**
     * Returns up to [count] questions for (topic, questionType, difficulty), bank-first.
     * May return fewer than [count] if generation of the shortfall fails for some items
     * (mirrors generateBatch's per-item error swallowing) — callers must handle a short list.
     * Claude calls are cut off at [deadline], and no generation starts too close to it;
     * bank rows are served regardless. No question in [excludeIds] is returned.
     * Every question returned matches [focus]. Throws [ValidationException] for an unknown sub-topic.
     * With [savedOnly], the list holds bank rows alone, up to [count], and may be empty: there is no
     * cap on the bank's share and Claude is never called.
     */
    fun getQuestions(
        topic: String,
        questionType: String,
        difficulty: String,
        userId: UUID,
        count: Int,
        deadline: Instant = Instant.now().plus(REQUEST_TIME_BUDGET),
        excludeIds: List<UUID> = emptyList(),
        focus: QuestionFocus = QuestionFocus(),
        background: Boolean = false,
        savedOnly: Boolean = false
    ): List<GeneratedQuestionResponse> {
        val known = withKnownSubtopic(topic, focus)
        val effectiveCount = count.coerceAtLeast(1)
        // ceil (not truncating toInt) so small/single-question requests aren't crushed to zero —
        // e.g. count=1 -> ceil(0.7)=1 (bank-first still applies to the single-question flow,
        // which is the whole point of Phase 1), count=5 -> ceil(3.5)=4, count=20 -> 14. The cap
        // still guarantees >=30% fresh generation per batch once counts grow past a couple.
        val maxFromBank = if (savedOnly) {
            effectiveCount
        } else {
            kotlin.math.ceil(effectiveCount * MAX_BANK_FRACTION).toInt().coerceAtMost(effectiveCount)
        }

        val bankRows = if (maxFromBank > 0) {
            findInBank(topic, questionType, difficulty, userId, maxFromBank, excludeIds, known)
        } else {
            emptyList()
        }

        if (bankRows.isNotEmpty()) {
            persistence.bumpUsage(bankRows.map { it.id })
        }

        val results = mutableListOf<GeneratedQuestionResponse>()
        results.addAll(bankRows.map { it.toResponse(topic, known) })

        val shortfall = effectiveCount - results.size
        if (shortfall > 0 && !savedOnly) {
            val taken = excludeIds.toSet() + bankRows.map { it.id }
            results.addAll(generateAndPersist(topic, questionType, difficulty, userId, shortfall, deadline, taken, known, background))
        }

        return results
    }

    /**
     * The stored spelling of the sub-topic [name] asks for under [topic]. The generator is given only
     * names found here, since what it writes goes into a bank that all students share.
     */
    fun knownSubtopic(topic: String, name: String): String {
        val key = subtopicKey(SubtopicCatalogue.currentName(name))
        val known = SubtopicCatalogue.namesFor(topic).asSequence() +
            generatedQuestionRepository.findSubtopics(topicNames(topic), Pageable.unpaged()).asSequence()
        return known.firstOrNull { key.isNotEmpty() && subtopicKey(it) == key }
            ?: throw ValidationException("That sub-topic is not available for this topic.")
    }

    /** The names a student can choose from under [topic], alphabetically. */
    fun subtopicChoices(topic: String): List<String> {
        if (practiceTopicName(topic) !in CATEGORIES) return emptyList()
        val inBank = generatedQuestionRepository
            .findServableSubtopics(topicNames(topic), PageRequest.of(0, MAX_KNOWN_SUBTOPICS))
        return mergeNames(SubtopicCatalogue.namesFor(topic), inBank).sortedWith(String.CASE_INSENSITIVE_ORDER)
    }

    /** One name for each sub-topic; the first spelling wins. */
    private fun mergeNames(first: Collection<String>, then: Collection<String>): List<String> =
        (first + then).filter { subtopicKey(it).isNotEmpty() }.distinctBy(::subtopicKey)

    private fun withKnownSubtopic(topic: String, focus: QuestionFocus) =
        focus.copy(subtopic = focus.subtopic?.let { knownSubtopic(topic, it) })

    private fun findInBank(
        topic: String,
        questionType: String,
        difficulty: String,
        userId: UUID,
        limit: Int,
        excludeIds: List<UUID>,
        focus: QuestionFocus
    ): List<GeneratedQuestion> = generatedQuestionRepository.findUnattemptedForUser(
        bankTopicsFor(topic), questionType, difficulty, userId, limit, excludeIds.toTypedArray(),
        focus.ncjmmStep, focus.subtopic?.let(::subtopicKey)
    )

    /**
     * A row may be stored under the category's other name or spell the sub-topic differently. It is
     * shown as asked for: the client counts plan progress by exact topic.
     */
    private fun GeneratedQuestion.toResponse(asked: String, focus: QuestionFocus): GeneratedQuestionResponse {
        val response = toResponse()
        return response.copy(
            topic = if (asked == ANY_TOPIC) practiceTopicName(topic) else asked,
            subtopic = focus.subtopic ?: response.subtopic
        )
    }

    /**
     * A checked mc, sata or dosage question from [topics] that the user hasn't attempted:
     * [preferredTopic] first, then the difficulty closest to [difficulty]. Never calls Claude.
     */
    fun findFallbackQuestion(
        topics: Collection<String>,
        preferredTopic: String,
        difficulty: String,
        userId: UUID
    ): GeneratedQuestionResponse? {
        val row = generatedQuestionRepository.findFallbackForUser(
            topics.flatMap(::topicNames), topicNames(preferredTopic), difficulty, userId
        ) ?: return null
        persistence.bumpUsage(listOf(row.id))
        return row.toResponse()
    }

    /**
     * A bank question the user hasn't attempted, which may be one already shown to them, but
     * not [lastShownId]. Never calls Claude.
     */
    fun findRepeatQuestion(
        topic: String,
        questionType: String,
        difficulty: String,
        userId: UUID,
        lastShownId: UUID,
        focus: QuestionFocus = QuestionFocus()
    ): GeneratedQuestionResponse? {
        val known = withKnownSubtopic(topic, focus)
        val row = findInBank(topic, questionType, difficulty, userId, 1, listOf(lastShownId), known)
            .firstOrNull() ?: return null
        persistence.bumpUsage(listOf(row.id))
        return row.toResponse(topic, known)
    }

    /**
     * Generates [shortfall] fresh questions via Claude (non-transactionally — see class doc),
     * then persists each one individually through [persistence]. Per-item failures (generation
     * or persistence) are logged and skipped, mirroring QuestionGenerationService.generateBatch's
     * "swallow and continue" behavior so one bad item doesn't sink the whole request.
     *
     * A question that turns out not to match [focus] is saved all the same, as it has been checked
     * and paid for, but is not returned. Each item gets at most one replacement, whether the first
     * question was rejected or didn't match.
     */
    private fun generateAndPersist(
        topic: String,
        questionType: String,
        difficulty: String,
        userId: UUID,
        shortfall: Int,
        deadline: Instant,
        taken: Set<UUID>,
        focus: QuestionFocus,
        background: Boolean
    ): List<GeneratedQuestionResponse> {
        fun outOfTime() = Duration.between(clock.instant(), deadline) < MIN_TIME_TO_GENERATE
        val generated = mutableListOf<GeneratedQuestionResponse>()
        val namesByTopic = mutableMapOf<String, MutableList<String>>()

        for (i in 0 until shortfall) {
            if (outOfTime()) break
            val category = categoriesFor(topic).random()
            try {
                val knownNames = namesByTopic.getOrPut(category) { bankSubtopics(category) }

                fun generate() = questionGenerationService.generateQuestion(
                    topic = category,
                    questionType = questionType,
                    difficulty = difficulty,
                    ncjmmStep = focus.ncjmmStep,
                    // With a sub-topic asked for, there is no name left to choose.
                    context = if (focus.subtopic == null) namingContext(category, knownNames) else null,
                    userId = userId.toString(),
                    deadline = deadline,
                    subtopic = focus.subtopic,
                    background = background
                )

                fun save(response: GeneratedQuestionResponse): GeneratedQuestionResponse {
                    val used = taken + generated.map { UUID.fromString(it.id) }
                    val name = cleanSubtopic(response)
                    val asked = focus.subtopic?.takeIf { name != null && subtopicKey(name) == subtopicKey(it) }
                    val saved = persistGenerated(response.copy(subtopic = asked ?: name), userId, used)
                    saved.subtopic?.takeUnless { it in knownNames }?.let { knownNames.add(it) }
                    return saved
                }

                var replaced = false
                var question: GeneratedQuestionResponse? = null
                while (question == null) {
                    try {
                        val saved = save(generate())
                        if (focus.matches(saved)) {
                            question = if (focus.subtopic == null) saved else saved.copy(subtopic = focus.subtopic)
                        } else if (replaced || outOfTime()) {
                            break
                        }
                    } catch (e: AnswerCheckFailedException) {
                        if (replaced || outOfTime()) throw e
                    }
                    replaced = true
                }
                question?.let { generated.add(it) }
            } catch (e: Exception) {
                logger.warn("Failed to generate/persist bank question $i for topic='$category': ${e.message}")
                // The rest would be refused, or fail the same way, too.
                if (e is ClaudeUnavailableException || background && e is RateLimitException) break
            }
        }

        return generated
    }

    private fun bankSubtopics(topic: String): MutableList<String> =
        generatedQuestionRepository
            .findSubtopics(topicNames(topic), PageRequest.of(0, MAX_KNOWN_SUBTOPICS))
            .toMutableList()

    /**
     * Reusing names keeps "Beta-blockers" from also turning up as "Beta blocker therapy", which would
     * split a student's results between the two. The catalogue's names are the ones students can choose.
     */
    private fun namingContext(topic: String, bankNames: List<String>): Map<String, Any>? =
        mergeNames(bankNames, SubtopicCatalogue.namesFor(topic))
            .takeIf { it.isNotEmpty() }
            ?.let { mapOf("existingSubtopics" to it) }

    /** Null when the generator gave no sub-topic, or only repeated the category. */
    private fun cleanSubtopic(response: GeneratedQuestionResponse): String? =
        response.subtopic
            ?.replace(Regex("\\s+"), " ")
            ?.trim()
            ?.take(MAX_SUBTOPIC_LENGTH)
            ?.let(SubtopicCatalogue::currentName)
            ?.takeUnless { name ->
                name.isEmpty() || name == "null" || topicNames(response.topic).any { it.equals(name, ignoreCase = true) }
            }

    /**
     * Persists a freshly-generated response and returns the response rebuilt around the
     * row's REAL persisted id.
     *
     * Critical correctness detail (not spelled out in the plan): generateQuestion() stamps
     * a fresh random `id` on its response (see QuestionGenerationService ~line 278). If
     * insertIfAbsent() hits a content_hash collision, it returns null — the row that actually
     * exists in the DB has a *different* id than the one on the response we just generated.
     * Returning the generated response's id in that case would hand the frontend an id with
     * no matching generated_questions row, breaking the FK when an attempt is later submitted.
     * So: on a collision return the existing row itself, since its options and answer key may
     * differ from the generated ones. A row that hasn't passed the answer check, or has been
     * pulled, is not served: this throws, so the item is skipped. So does an existing row that is
     * in [taken] or that the user has already attempted.
     */
    private fun persistGenerated(
        response: GeneratedQuestionResponse,
        userId: UUID,
        taken: Set<UUID>
    ): GeneratedQuestionResponse {
        val contentHash = computeContentHash(response.topic, response.type, response.stem)
        val optionsJson = mapper.writeValueAsString(response.options.map {
            mapOf("id" to it.id, "text" to it.text, "isCorrect" to it.isCorrect)
        })
        val correctAnswerJson = mapper.writeValueAsString(buildCorrectAnswer(response))

        val persistedId = persistence.insertIfAbsent(
            id = UUID.fromString(response.id),
            topic = response.topic,
            questionType = response.type,
            difficulty = response.difficulty,
            // The model writes these two; anything over the column size would lose a question already paid for.
            ncjmmStep = response.ncjmmStep.take(MAX_NCJMM_STEP_LENGTH),
            stem = response.stem,
            optionsJson = optionsJson,
            correctAnswerJson = correctAnswerJson,
            rationale = response.rationale,
            source = response.source.take(MAX_SOURCE_LENGTH),
            contentHash = contentHash,
            subtopic = response.subtopic,
            drug = response.drug
        )

        if (persistedId != null) {
            response.drug?.let(drugRotation::release)
            return if (persistedId.toString() == response.id) response else response.copy(id = persistedId.toString())
        }

        // null => content_hash collision
        val existing = generatedQuestionRepository.findByContentHash(contentHash)
            ?: throw IllegalStateException("insertIfAbsent returned null but no row found for content_hash=$contentHash")
        check(existing.answerCheck == GeneratedQuestion.ANSWER_CHECK_PASSED) {
            "Bank question ${existing.id} has the same content but has not passed its answer check"
        }
        check(existing.pulledAt == null) { "Bank question ${existing.id} has the same content but was pulled" }
        check(existing.id !in taken && questionAttemptRepository.findByUserIdAndQuestionId(userId, existing.id).isEmpty()) {
            "Bank question ${existing.id} has the same content and was already served"
        }
        return existing.toResponse()
    }

    /**
     * sha256(normalized "topic|type|stem"), where normalization is a pure, fast string transform
     * (no DB/LLM calls — required, since this runs synchronously in the persistence path).
     *
     * Validation finding (Context Engineer — see plan's "validates content_hash normalization"):
     * plain lowercase+trim, as originally documented in the V8 migration comment, is NOT stable
     * enough for "the same conceptual question regenerated" to collide on `stem`. Claude's JSON
     * output varies in trivial-but-hash-breaking ways across calls even when the underlying
     * question is conceptually identical:
     *   - Smart/curly quotes vs. straight quotes ( "..."/'...' vs "..."/'...' ), and en/em dashes
     *     vs. hyphens — common in natural-language model output, invisible to a human reader,
     *     fatal to an exact-byte hash comparison
     *   - Irregular whitespace: double spaces, tabs, or embedded newlines from how the model
     *     wraps long stems, none of which `trim()` touches (it only strips the ends)
     *   - Trailing punctuation noise (e.g., a stray trailing period/space after the question
     *     mark) that varies run-to-run without changing the question's meaning
     *   - Residual markdown artifacts (e.g., stray `**`/backticks) that survive
     *     parseQuestionResponse's cleanup, which only strips ```json fences, not inline emphasis
     * Left deliberately UNCHANGED / OUT OF SCOPE: true semantic near-duplicate detection (Claude
     * paraphrasing the same scenario with different wording entirely). That needs similarity
     * infrastructure the plan explicitly defers — this function only closes the gap on
     * "byte-identical-in-substance but formatted differently," not "differently-worded but
     * conceptually the same." Don't extend this into fuzzy matching.
     */
    private fun computeContentHash(topic: String, questionType: String, stem: String): String {
        val normalized = listOf(topic, questionType, stem)
            .joinToString("|") { normalizeForHash(it) }
        val digest = MessageDigest.getInstance("SHA-256").digest(normalized.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    /**
     * Lowercase + strip markdown emphasis markers + fold typographic punctuation variants
     * (smart quotes, en/em dashes) to their ASCII equivalents + collapse all whitespace runs
     * to a single space + trim trailing sentence-ending punctuation, then trim. Each step is
     * a constant-time string operation — no regex backtracking risk, no I/O.
     *
     * Bug fix (Context Engineer, second pass): the doc on this function originally *named*
     * "residual markdown artifacts (stray `**`/backticks)" as a real source of hash divergence
     * — parseQuestionResponse only strips ```json fences, never inline `**bold**`/`_italic_`/
     * `` `code` `` emphasis from the parsed stem — but the transform itself never folded them.
     * That meant the documented gap was actually live: two calls returning the conceptually
     * identical stem, one plain and one with stray emphasis markers around a drug name or
     * value (a realistic LLM-formatting variance), would hash to different rows and silently
     * duplicate the bank. Removing `*`, `_`, and `` ` `` outright (rather than pattern-matching
     * paired delimiters) keeps this a trivial O(n) char filter with no backtracking risk; NCLEX
     * stems have no legitimate clinical use for these characters, so dropping them can't
     * conflate two genuinely different questions.
     *
     * Order matters: markdown-strip and quote/dash folding must run before the trailing-
     * punctuation trim so a stem ending in a run of asterisks or a smart quote/period
     * normalizes the same as one ending in the plain ASCII equivalent; whitespace collapse
     * runs last so any spaces exposed by removing emphasis markers (e.g. emphasis markers
     * sandwiched between words collapsing to a bare separator) still collapse correctly.
     */
    private fun normalizeForHash(value: String): String {
        val lowered = value.lowercase()
        val markdownStripped = lowered
            .replace("*", "")
            .replace("_", "")
            .replace("`", "")
        val foldedQuotes = markdownStripped
            .replace('‘', '\'').replace('’', '\'')   // ‘ ’ -> '
            .replace('“', '"').replace('”', '"')      // “ ” -> "
            .replace('–', '-').replace('—', '-')      // – — -> -
        val collapsedWhitespace = foldedQuotes.replace(Regex("\\s+"), " ").trim()
        return collapsedWhitespace.trimEnd('.', '!', '?', ',', ';', ':', ' ')
    }
}

/**
 * Shapes correct_answer as {"correctOptionIds": [...]} (+ "calculation" for dosage types),
 * mirroring how the frontend's scoreMC/scoreSATA/scoreDosage interpret options/answers —
 * so the exam's gradeAnswer can compare the chosen answers against this JSONB without any
 * further translation.
 */
internal fun buildCorrectAnswer(response: GeneratedQuestionResponse): Map<String, Any> {
    val correctOptionIds = response.options.filter { it.isCorrect }.map { it.id }
    val base = mutableMapOf<String, Any>("correctOptionIds" to correctOptionIds)
    response.calculation?.let { calc ->
        base["calculation"] = mapOf(
            "formula" to calc.formula,
            "correctAnswer" to calc.correctAnswer,
            "unit" to calc.unit,
            "tolerance" to (calc.tolerance ?: 0.0)
        )
    }
    return base
}

internal fun GeneratedQuestion.toResponse(): GeneratedQuestionResponse {
    val options = this.options.map {
        QuestionOptionDTO(
            id = (it["id"] as? String) ?: "",
            text = (it["text"] as? String) ?: "",
            isCorrect = (it["isCorrect"] as? Boolean) ?: false
        )
    }
    @Suppress("UNCHECKED_CAST")
    val calculation = (this.correctAnswer["calculation"] as? Map<String, Any>)?.let { calc ->
        CalculationDTO(
            formula = (calc["formula"] as? String) ?: "",
            correctAnswer = (calc["correctAnswer"] as? Number)?.toDouble() ?: 0.0,
            unit = (calc["unit"] as? String) ?: "",
            tolerance = (calc["tolerance"] as? Number)?.toDouble()
        )
    }
    return GeneratedQuestionResponse(
        id = this.id.toString(),
        type = this.questionType,
        stem = this.stem,
        options = options,
        rationale = this.rationale,
        ncjmmStep = this.ncjmmStep ?: "recognize_cues",
        ncjmmValidated = true,
        topic = this.topic,
        subtopic = this.subtopic,
        difficulty = this.difficulty,
        source = this.source ?: "Bank",
        sourceKey = this.topic,
        partialCredit = if (this.questionType == "sata") true else null,
        calculation = calculation,
        createdAt = this.createdAt.toString()
    )
}

/**
 * Separate collaborator bean for the short, per-item @Transactional persistence operations.
 *
 * Why a separate bean rather than a private @Transactional method on QuestionBankService:
 * Spring's @Transactional is proxy-based — it only intercepts calls that arrive through the
 * proxy. A same-class `this.someTransactionalMethod()` call bypasses the proxy entirely, so
 * the annotation would be silently ignored (the classic Spring self-invocation pitfall). Putting
 * these methods on a distinct bean and injecting it guarantees every call goes through the proxy
 * and actually opens/commits a transaction — and keeps each transaction short-lived (no LLM
 * calls inside it), per the plan's "Transaction boundaries" finding.
 */
@Component
class QuestionBankPersistence(
    private val generatedQuestionRepository: GeneratedQuestionRepository
) {
    @Transactional
    fun insertIfAbsent(
        id: UUID,
        topic: String,
        questionType: String,
        difficulty: String,
        ncjmmStep: String?,
        stem: String,
        optionsJson: String,
        correctAnswerJson: String,
        rationale: String,
        source: String?,
        contentHash: String,
        subtopic: String?,
        drug: String? = null
    ): UUID? = generatedQuestionRepository.insertIfAbsent(
        id = id,
        topic = topic,
        questionType = questionType,
        difficulty = difficulty,
        ncjmmStep = ncjmmStep,
        stem = stem,
        options = optionsJson,
        correctAnswer = correctAnswerJson,
        rationale = rationale,
        source = source,
        contentHash = contentHash,
        subtopic = subtopic,
        drug = drug
    )

    /**
     * DBA verification note: a single `UPDATE ... WHERE id IN (:ids)` already can't deadlock
     * against itself — Postgres acquires row locks in the scan order it chooses for *that*
     * statement (heap/index order), which is identical for every session regardless of the
     * literal order of the IN-list, so concurrent bumps over overlapping id sets always lock
     * in the same global order and simply serialize (confirmed empirically: two concurrent
     * UPDATEs over the same 4 rows in opposite IN-list orders serialized cleanly with no
     * deadlock). Sorting the ids here is therefore not load-bearing for deadlock-avoidance —
     * Postgres already guarantees it for this single-statement shape. We keep the sort anyway
     * because it's free (list is small, bounded by `count` <= 20) and makes the lock order
     * deterministic/predictable if this ever evolves into multiple statements per transaction
     * (e.g. a future per-row update path), where literal-order *would* start to matter.
     */
    @Transactional
    fun bumpUsage(ids: List<UUID>) {
        if (ids.isEmpty()) return
        generatedQuestionRepository.bumpUsage(ids.sorted(), Instant.now())
    }
}
