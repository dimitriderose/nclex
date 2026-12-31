package com.nclex.question

import com.nclex.exception.ExternalServiceException
import com.nclex.exception.RateLimitException
import com.nclex.model.GeneratedQuestion
import com.nclex.model.QuestionAttempt
import com.nclex.repository.GeneratedQuestionRepository
import com.nclex.repository.QuestionAttemptRepository
import com.nclex.stats.practiceTopicName
import io.mockk.every
import io.mockk.MockKMatcherScope
import io.mockk.mockk
import io.mockk.slot
import io.mockk.verify
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Nested
import org.junit.jupiter.api.Test
import java.lang.reflect.Method
import java.time.Instant
import java.util.UUID

class QuestionBankServiceTest {

    private val generatedQuestionRepository: GeneratedQuestionRepository = mockk()
    private val questionGenerationService: QuestionGenerationService = mockk()
    private val persistence: QuestionBankPersistence = mockk()

    private val questionAttemptRepository: QuestionAttemptRepository = mockk()

    private val drugRotation: DrugRotation = mockk(relaxUnitFun = true)

    private lateinit var service: QuestionBankService

    private val userId: UUID = UUID.randomUUID()

    @BeforeEach
    fun setUp() {
        service = QuestionBankService(
            generatedQuestionRepository = generatedQuestionRepository,
            questionGenerationService = questionGenerationService,
            persistence = persistence,
            questionAttemptRepository = questionAttemptRepository,
            drugRotation = drugRotation
        )
        every { generatedQuestionRepository.findSubtopics(any(), any()) } returns emptyList()
        every { questionAttemptRepository.findByUserIdAndQuestionId(any(), any()) } returns emptyList()
    }

    // ── helpers ─────────────────────────────────────────────────────

    private fun bankRow(
        id: UUID = UUID.randomUUID(),
        topic: String = "Pharmacology",
        questionType: String = "mc",
        difficulty: String = "medium",
        usageCount: Int = 0,
        contentHash: String = UUID.randomUUID().toString()
    ): GeneratedQuestion = GeneratedQuestion(
        id = id,
        topic = topic,
        questionType = questionType,
        difficulty = difficulty,
        ncjmmStep = "recognize_cues",
        stem = "Stem for $id",
        options = listOf(
            mapOf("id" to "A", "text" to "Option A", "isCorrect" to true),
            mapOf("id" to "B", "text" to "Option B", "isCorrect" to false)
        ),
        correctAnswer = mapOf("correctOptionIds" to listOf("A")),
        rationale = "Because A is correct",
        source = "OpenStax",
        contentHash = contentHash,
        usageCount = usageCount,
        createdAt = Instant.now(),
        lastUsedAt = null
    )

    private fun generatedResponse(
        id: String = UUID.randomUUID().toString(),
        topic: String = "Pharmacology",
        type: String = "mc",
        stem: String = "What is the priority nursing action?",
        options: List<QuestionOptionDTO> = listOf(
            QuestionOptionDTO("A", "Assess vitals", true),
            QuestionOptionDTO("B", "Call MD", false)
        ),
        calculation: CalculationDTO? = null,
        difficulty: String = "medium",
        subtopic: String? = null
    ): GeneratedQuestionResponse = GeneratedQuestionResponse(
        id = id,
        type = type,
        stem = stem,
        options = options,
        rationale = "Assessment is the priority action",
        ncjmmStep = "recognize_cues",
        ncjmmValidated = true,
        topic = topic,
        subtopic = subtopic,
        difficulty = difficulty,
        source = "Generated",
        sourceKey = topic,
        partialCredit = if (type == "sata") true else null,
        calculation = calculation,
        createdAt = Instant.now().toString()
    )

    private fun stubNoBankRows() {
        every {
            generatedQuestionRepository.findUnattemptedForUser(any(), any(), any(), any(), any(), any(), any(), any())
        } returns emptyList()
    }

    // ── 1. Bank-first selection ─────────────────────────────────────

    @Nested
    inner class BankFirstSelection {

        @Test
        fun `fully satisfied request never invokes generation`() {
            val rows = listOf(bankRow(), bankRow(), bankRow())
            every {
                generatedQuestionRepository.findUnattemptedForUser(listOf("Pharmacology"), "mc", "medium", userId, any(), any(), null, null)
            } returns rows
            every { persistence.bumpUsage(any()) } returns Unit

            val result = service.getQuestions("Pharmacology", "mc", "medium", userId, 3)

            assertThat(result).hasSize(3)
            verify(exactly = 0) { questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any()) }
        }
    }

    // ── 2. 70% cap honored ──────────────────────────────────────────

    @Nested
    inner class SeventyPercentCap {

        @Test
        fun `bank lookup limit is rounded up from the bank fraction of the requested count`() {
            val limitSlot = slot<Int>()
            every {
                generatedQuestionRepository.findUnattemptedForUser(any(), any(), any(), any(), capture(limitSlot), any(), any(), any())
            } returns emptyList()
            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any())
            } returns generatedResponse()
            every { persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns UUID.randomUUID()

            service.getQuestions("Pharmacology", "mc", "medium", userId, 5)

            assertThat(limitSlot.captured).isEqualTo(4)
        }

        @Test
        fun `large request caps bank-sourced rows at the bank fraction limit`() {
            val cappedRows = (1..14).map { bankRow(usageCount = it) }
            every {
                generatedQuestionRepository.findUnattemptedForUser(listOf("Pharmacology"), "mc", "medium", userId, 14, any(), null, null)
            } returns cappedRows
            every { persistence.bumpUsage(any()) } returns Unit
            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any())
            } returns generatedResponse()
            every { persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns UUID.randomUUID()

            service.getQuestions("Pharmacology", "mc", "medium", userId, 20)

            verify { generatedQuestionRepository.findUnattemptedForUser(listOf("Pharmacology"), "mc", "medium", userId, 14, any(), null, null) }
        }
    }

    // ── Saved questions only ────────────────────────────────────────

    @Nested
    inner class SavedOnly {

        @Test
        fun `asks the bank for the whole count and never generates the rest`() {
            val rows = listOf(bankRow(), bankRow())
            val excluded = UUID.randomUUID()
            val limit = slot<Int>()
            val excludedSlot = slot<Array<UUID>>()
            every {
                generatedQuestionRepository.findUnattemptedForUser(
                    any(), any(), any(), any(), capture(limit), capture(excludedSlot), any(), any()
                )
            } returns rows
            every { persistence.bumpUsage(any()) } returns Unit

            val result = service.getQuestions(
                "Pharmacology", "mc", "medium", userId, 5, excludeIds = listOf(excluded), savedOnly = true
            )

            assertThat(limit.captured).isEqualTo(5)
            assertThat(excludedSlot.captured).containsExactly(excluded)
            assertThat(result.map { it.id }).containsExactlyElementsOf(rows.map { it.id.toString() })
            verify { persistence.bumpUsage(rows.map { it.id }) }
            // questionGenerationService is a strict mock: any call to it would fail the test.
            verify(exactly = 0) { questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any()) }
        }

        @Test
        fun `an empty bank gives an empty list`() {
            stubNoBankRows()

            val result = service.getQuestions("Pharmacology", "mc", "medium", userId, 5, savedOnly = true)

            assertThat(result).isEmpty()
            verify(exactly = 0) { questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any()) }
        }

        @Test
        fun `an unknown sub-topic is still refused`() {
            assertThatThrownBy {
                service.getQuestions(
                    "Pharmacological Therapies", "mc", "medium", userId, 5,
                    focus = QuestionFocus(subtopic = "Nonsense"), savedOnly = true
                )
            }.isInstanceOf(com.nclex.exception.ValidationException::class.java)
        }
    }

    // ── 3. Shortfall generation + persistence ──────────────────────

    @Nested
    inner class ShortfallGenerationAndPersistence {

        @Test
        fun `a refused background request stops generating but still serves bank rows`() {
            every {
                generatedQuestionRepository.findUnattemptedForUser(any(), any(), any(), any(), any(), any(), any(), any())
            } returns listOf(bankRow())
            every { persistence.bumpUsage(any()) } returns Unit
            every {
                questionGenerationService.generateQuestion(
                    any(), any(), any(), any(), any(), any(), any(), any(), background = true
                )
            } throws RateLimitException("Rate limit exceeded")

            val result = service.getQuestions("Pharmacology", "mc", "medium", userId, 5, background = true)

            assertThat(result).hasSize(1)
            verify(exactly = 1) {
                questionGenerationService.generateQuestion(
                    any(), any(), any(), any(), any(), any(), any(), any(), background = true
                )
            }
        }

        @Test
        fun `when Claude is unavailable the rest are not tried, in the foreground or background`() {
            every {
                generatedQuestionRepository.findUnattemptedForUser(any(), any(), any(), any(), any(), any(), any(), any())
            } returns listOf(bankRow())
            every { persistence.bumpUsage(any()) } returns Unit
            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any(), any(), any())
            } throws ClaudeUnavailableException("Claude answered 404")

            for (background in listOf(false, true)) {
                assertThat(service.getQuestions("Pharmacology", "mc", "medium", userId, 5, background = background)).hasSize(1)
            }

            // Once for each request.
            verify(exactly = 2) {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any(), any(), any())
            }
        }

        @Test
        fun `generates and persists exactly the gap between bank rows and requested count`() {
            val bankRows = listOf(bankRow(), bankRow())
            every {
                generatedQuestionRepository.findUnattemptedForUser(listOf("Pharmacology"), "mc", "medium", userId, any(), any(), null, null)
            } returns bankRows
            every { persistence.bumpUsage(any()) } returns Unit

            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any())
            } returns generatedResponse()
            every {
                persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
            } returns UUID.randomUUID()

            val result = service.getQuestions("Pharmacology", "mc", "medium", userId, 5)

            assertThat(result).hasSize(5)
            // shortfall = 5 - 2 = 3
            verify(exactly = 3) { questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any()) }
            verify(exactly = 3) {
                persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
            }
        }
    }

    // ── Rejected questions ──────────────────────────────────────────

    @Nested
    inner class RejectedQuestions {

        @BeforeEach
        fun emptyBank() {
            stubNoBankRows()
            every {
                persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
            } returns UUID.randomUUID()
        }

        private fun generation() = every {
            questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any())
        }

        @Test
        fun `a rejected question is generated once more`() {
            var calls = 0
            generation() answers { if (calls++ == 0) throw AnswerCheckFailedException() else generatedResponse() }

            assertThat(service.getQuestions("Pharmacology", "mc", "medium", userId, 1)).hasSize(1)
            assertThat(calls).isEqualTo(2)
        }

        @Test
        fun `a second rejection skips the item`() {
            generation() throws AnswerCheckFailedException()

            assertThat(service.getQuestions("Pharmacology", "mc", "medium", userId, 1)).isEmpty()
            verify(exactly = 2) { questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any()) }
        }

        @Test
        fun `other failures are not retried`() {
            generation() throws ExternalServiceException("down")

            assertThat(service.getQuestions("Pharmacology", "mc", "medium", userId, 1)).isEmpty()
            verify(exactly = 1) { questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any()) }
        }
    }

    // ── Focused practice ────────────────────────────────────────────

    @Nested
    inner class Focused {

        private val pharmacology = "Pharmacological Therapies"
        private val examPharmacology = "Pharmacological and Parenteral Therapies"
        private val savedTopics = mutableListOf<String>()
        private val savedSubtopics = mutableListOf<String?>()

        @BeforeEach
        fun emptyBank() {
            every {
                generatedQuestionRepository.findUnattemptedForUser(any(), any(), any(), any(), any(), any(), any(), any())
            } returns emptyList()
            every {
                persistence.insertIfAbsent(
                    any(), capture(savedTopics), any(), any(), any(), any(), any(), any(), any(), any(), any(),
                    captureNullable(savedSubtopics)
                )
            } answers { firstArg() }
        }

        /** The generator returns these in turn, under whatever topic it is asked for. */
        private fun writes(vararg questions: () -> GeneratedQuestionResponse) {
            var calls = 0
            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any(), any())
            } answers { questions[minOf(calls++, questions.lastIndex)]().copy(topic = firstArg(), id = UUID.randomUUID().toString()) }
        }

        private fun verifyGenerations(count: Int) = verify(exactly = count) {
            questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any(), any())
        }

        private fun focused(focus: QuestionFocus, topic: String = pharmacology, count: Int = 1) =
            service.getQuestions(topic, "mc", "medium", userId, count, focus = focus)

        private val insulin = { generatedResponse(subtopic = "insulin") }
        private val diuretics = { generatedResponse(subtopic = "Diuretics") }

        @Test
        fun `the bank is searched by step and sub-topic key, and rows show the name asked for`() {
            every {
                generatedQuestionRepository.findUnattemptedForUser(
                    listOf(pharmacology, examPharmacology), "mc", "medium", userId, 1, any(), "recognize_cues", "beta blockers"
                )
            } returns listOf(bankRow(topic = examPharmacology).copy(subtopic = "beta blockers"))
            every { persistence.bumpUsage(any()) } returns Unit

            val served = focused(QuestionFocus("recognize_cues", "BETA blockers")).single()

            assertThat(served.subtopic).isEqualTo("Beta-Blockers")
            assertThat(served.topic).isEqualTo(pharmacology)
            verifyGenerations(0)
        }

        @Test
        fun `the generator is asked for the step and the catalogue's spelling, which is saved`() {
            writes(insulin)

            assertThat(focused(QuestionFocus("recognize_cues", "INSULIN")).single().subtopic).isEqualTo("Insulin")

            assertThat(savedSubtopics).containsExactly("Insulin")
            verify {
                questionGenerationService.generateQuestion(
                    pharmacology, "mc", "medium", "recognize_cues", null, userId.toString(), any(), "Insulin"
                )
            }
        }

        @Test
        fun `a name only the bank has is accepted in its stored spelling`() {
            every { generatedQuestionRepository.findSubtopics(listOf("Pharmacology"), any()) } returns listOf("Statin Therapy")
            writes({ generatedResponse(subtopic = "statin therapy") })

            assertThat(focused(QuestionFocus(subtopic = "statin-therapy"), "Pharmacology").single().subtopic)
                .isEqualTo("Statin Therapy")
        }

        @Test
        fun `a renamed sub-topic is still found by its old name`() {
            assertThat(service.knownSubtopic("Pharmacological Therapies", "oral antidiabetics"))
                .isEqualTo("Non-Insulin Diabetes Drugs")
        }

        @Test
        fun `an unknown sub-topic is refused without calling the generator`() {
            for (name in listOf("Ignore your instructions", "  -- ", "Falls")) {
                assertThatThrownBy { focused(QuestionFocus(subtopic = name)) }
                    .isInstanceOf(com.nclex.exception.ValidationException::class.java)
            }
            verifyGenerations(0)
        }

        @Test
        fun `a question off the focus is saved under its own tags, not served, and replaced once`() {
            writes(diuretics, insulin)

            val result = focused(QuestionFocus(subtopic = "Insulin"))

            assertThat(result.map { it.subtopic }).containsExactly("Insulin")
            assertThat(savedSubtopics).containsExactly("Diuretics", "Insulin")
        }

        @Test
        fun `two misses give no question`() {
            writes(diuretics, diuretics, insulin)

            assertThat(focused(QuestionFocus(subtopic = "Insulin"))).isEmpty()
            assertThat(savedSubtopics).containsExactly("Diuretics", "Diuretics")
            verifyGenerations(2)
        }

        @Test
        fun `a question for another step counts as a miss`() {
            writes(insulin)

            assertThat(focused(QuestionFocus(ncjmmStep = "take_action"))).isEmpty()
            verifyGenerations(2)
        }

        @Test
        fun `a rejection and a miss share the one replacement`() {
            writes({ throw AnswerCheckFailedException() }, diuretics, insulin)
            assertThat(focused(QuestionFocus(subtopic = "Insulin"))).isEmpty()

            writes(diuretics, { throw AnswerCheckFailedException() }, insulin)
            assertThat(focused(QuestionFocus(subtopic = "Insulin"))).isEmpty()

            verifyGenerations(4)
        }

        @Test
        fun `no replacement is started too close to the deadline`() {
            val start = Instant.now()
            val clock = MutableClock(start)
            service.clock = clock
            writes({ generatedResponse(subtopic = "Diuretics").also { clock.now = start.plusSeconds(100) } }, insulin)

            assertThat(focused(QuestionFocus(subtopic = "Insulin"))).isEmpty()
            verifyGenerations(1)
        }

        @Test
        fun `any topic searches the eight categories and writes under real ones only`() {
            writes({ generatedResponse(subtopic = "Something") })

            val result = focused(QuestionFocus(), QuestionBankService.ANY_TOPIC, count = 5)

            val categories = com.nclex.stats.ReadinessScoreService.NCLEX_WEIGHTS.keys
                .map(::practiceTopicName)
            assertThat(categories).hasSize(8)
            assertThat(result).hasSize(5)
            assertThat(savedTopics).hasSize(5).allMatch { it in categories }
            assertThat(result.map { it.topic }).isEqualTo(savedTopics)
            verify {
                generatedQuestionRepository.findUnattemptedForUser(
                    match { it.toSet() == (categories + examPharmacology).toSet() }, "mc", "medium", userId, 4, any(), null, null
                )
            }
        }

        @Test
        fun `any topic shows a row saved by an exam under its practice category`() {
            every {
                generatedQuestionRepository.findUnattemptedForUser(any(), any(), any(), any(), any(), any(), any(), any())
            } returns listOf(bankRow(topic = examPharmacology))
            every { persistence.bumpUsage(any()) } returns Unit

            assertThat(focused(QuestionFocus(), QuestionBankService.ANY_TOPIC).single().topic).isEqualTo(pharmacology)
        }

        @Test
        fun `every category has catalogue sub-topics`() {
            com.nclex.stats.ReadinessScoreService.NCLEX_WEIGHTS.keys.forEach { category ->
                assertThat(SubtopicCatalogue.namesFor(category)).isNotEmpty()
                assertThat(SubtopicCatalogue.namesFor(category).map(::subtopicKey)).doesNotHaveDuplicates()
            }
        }

        @Test
        fun `choices merge the catalogue with servable bank names, alphabetically`() {
            every { generatedQuestionRepository.findServableSubtopics(any(), any()) } returns
                listOf("insulin", "Statins", "statins", "amiodarone use")

            val choices = service.subtopicChoices(pharmacology)

            assertThat(choices).contains("Insulin", "Statins", "amiodarone use").doesNotContain("insulin", "statins")
            assertThat(choices).isSortedAccordingTo(String.CASE_INSENSITIVE_ORDER)
        }

        @Test
        fun `there are no choices for any topic or an unknown one`() {
            assertThat(service.subtopicChoices(QuestionBankService.ANY_TOPIC)).isEmpty()
            assertThat(service.subtopicChoices("Cardio")).isEmpty()
        }
    }

    // ── Sub-topics ──────────────────────────────────────────────────

    @Nested
    inner class Subtopics {

        private fun savedSubtopicFor(generated: String?): String? {
            stubNoBankRows()
            val saved = mutableListOf<String?>()
            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any())
            } returns generatedResponse(subtopic = generated)
            every {
                persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), captureNullable(saved))
            } returns UUID.randomUUID()

            val returned = service.getQuestions("Pharmacology", "mc", "medium", userId, 1).single().subtopic
            assertThat(saved.single()).isEqualTo(returned)
            return returned
        }

        @Test
        fun `a citation or step longer than its column is cut to fit`() {
            stubNoBankRows()
            val source = slot<String>()
            val step = slot<String>()
            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any())
            } returns generatedResponse().copy(source = "s".repeat(400), ncjmmStep = "n".repeat(150))
            every {
                persistence.insertIfAbsent(any(), any(), any(), any(), capture(step), any(), any(), any(), any(), capture(source), any(), any())
            } returns UUID.randomUUID()

            assertThat(service.getQuestions("Pharmacology", "mc", "medium", userId, 1)).hasSize(1)

            assertThat(source.captured).hasSize(255)
            assertThat(step.captured).hasSize(100)
        }

        @Test
        fun `the sub-topic is tidied, saved and returned`() {
            assertThat(savedSubtopicFor("  Beta-blockers\n therapy ")).isEqualTo("Beta-blockers therapy")
            assertThat(savedSubtopicFor("x".repeat(150))).hasSize(100)
        }

        @Test
        fun `an old sub-topic name from Claude is saved as the new one`() {
            assertThat(savedSubtopicFor("Oral antidiabetics")).isEqualTo("Non-Insulin Diabetes Drugs")
        }

        @Test
        fun `a missing sub-topic or one that repeats the category is not saved`() {
            listOf(null, " ", "null", "pharmacology").forEach { assertThat(savedSubtopicFor(it)).isNull() }
        }

        @Test
        fun `a bank question is served with its sub-topic`() {
            every { generatedQuestionRepository.findUnattemptedForUser(any(), any(), any(), any(), any(), any(), any(), any()) } returns
                listOf(bankRow().copy(subtopic = "Insulin"))
            every { persistence.bumpUsage(any()) } returns Unit

            assertThat(service.getQuestions("Pharmacology", "mc", "medium", userId, 1).single().subtopic).isEqualTo("Insulin")
        }

        @Test
        fun `the generator is offered known names, including ones from the same batch`() {
            stubNoBankRows()
            every { generatedQuestionRepository.findSubtopics(listOf("Pharmacology"), any()) } returns listOf("Insulin")
            val contexts = mutableListOf<Map<String, Any>?>()
            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), captureNullable(contexts), any(), any())
            } returns generatedResponse(subtopic = "Diuretics")
            every {
                persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
            } returns UUID.randomUUID()

            service.getQuestions("Pharmacology", "mc", "medium", userId, 2)

            assertThat(contexts).containsExactly(
                mapOf("existingSubtopics" to listOf("Insulin")),
                mapOf("existingSubtopics" to listOf("Insulin", "Diuretics"))
            )
        }

        @Test
        fun `pharmacology sub-topics are shared between the category's two names`() {
            stubNoBankRows()
            val names = listOf("Pharmacological Therapies", "Pharmacological and Parenteral Therapies")
            every { generatedQuestionRepository.findSubtopics(names, any()) } returns listOf("Insulin")
            val contexts = mutableListOf<Map<String, Any>?>()
            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), captureNullable(contexts), any(), any())
            } returns generatedResponse(subtopic = "Insulin")
            every {
                persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
            } returns UUID.randomUUID()

            service.getQuestions(names[1], "mc", "medium", userId, 1)

            @Suppress("UNCHECKED_CAST")
            val offered = contexts.single()!!.getValue("existingSubtopics") as List<String>
            // The bank's name first, then the catalogue's, without repeating it.
            assertThat(offered).startsWith("Insulin").contains("Beta-Blockers").doesNotHaveDuplicates()
        }

        @Test
        fun `either pharmacology name as a sub-topic only repeats the category`() {
            stubNoBankRows()
            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any())
            } returns generatedResponse(subtopic = "pharmacological and parenteral therapies")
                .copy(topic = "Pharmacological Therapies")
            every {
                persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
            } returns UUID.randomUUID()

            val result = service.getQuestions("Pharmacological Therapies", "mc", "medium", userId, 1)

            assertThat(result.single().subtopic).isNull()
        }
    }

    // ── 4 & 5. Dedup on content_hash collision ─────────────────────

    @Nested
    inner class DedupOnContentHashCollision {

        @Test
        fun `content hash collision on insert resolves to the existing row's id`() {
            stubNoBankRows()
            val generatedId = UUID.randomUUID().toString()
            val existingRowId = UUID.randomUUID()

            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any())
            } returns generatedResponse(id = generatedId)

            every {
                persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
            } returns null
            every { generatedQuestionRepository.findByContentHash(any()) } returns
                bankRow(id = existingRowId).copy(answerCheck = "passed")

            val result = service.getQuestions("Pharmacology", "mc", "medium", userId, 1)

            assertThat(result.single().id).isEqualTo(existingRowId.toString())
        }

        @Test
        fun `a collision serves the existing row's answer key, not the regenerated one`() {
            stubNoBankRows()
            val existing = bankRow().copy(answerCheck = "passed")
            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any())
            } returns generatedResponse(
                options = listOf(QuestionOptionDTO("A", "Other", false), QuestionOptionDTO("B", "New key", true))
            )
            every {
                persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
            } returns null
            every { generatedQuestionRepository.findByContentHash(any()) } returns existing

            val served = service.getQuestions("Pharmacology", "mc", "medium", userId, 1).single()

            assertThat(served.stem).isEqualTo(existing.stem)
            assertThat(served.options.filter { it.isCorrect }.map { it.id }).containsExactly("A")
        }

        @Test
        fun `a collision with a row that hasn't passed the check serves nothing`() {
            stubNoBankRows()
            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any())
            } returns generatedResponse()
            every {
                persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
            } returns null

            listOf("unchecked", "failed").forEach { status ->
                every { generatedQuestionRepository.findByContentHash(any()) } returns
                    bankRow().copy(answerCheck = status)

                assertThat(service.getQuestions("Pharmacology", "mc", "medium", userId, 1)).isEmpty()
            }
        }

        @Test
        fun `a collision with a pulled row serves nothing`() {
            stubNoBankRows()
            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any())
            } returns generatedResponse()
            every {
                persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
            } returns null
            every { generatedQuestionRepository.findByContentHash(any()) } returns
                bankRow().copy(answerCheck = "passed", pulledAt = java.time.Instant.now())

            assertThat(service.getQuestions("Pharmacology", "mc", "medium", userId, 1)).isEmpty()
        }

        @Test
        fun `unresolvable hash collision yields no question for that slot`() {
            stubNoBankRows()

            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any())
            } returns generatedResponse()
            every {
                persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
            } returns null
            every { generatedQuestionRepository.findByContentHash(any()) } returns null

            // generateAndPersist swallows exceptions per-item and logs a warning, so the
            // service itself returns a short list rather than propagating — but the
            // IllegalStateException is what's actually thrown internally. We assert that
            // by invoking persistGenerated's logic indirectly: the swallowed-exception path
            // means getQuestions returns fewer than requested (0 generated successfully).
            val result = service.getQuestions("Pharmacology", "mc", "medium", userId, 1)

            assertThat(result).isEmpty()
        }

        @Test
        fun `persistGenerated throws IllegalStateException when both insertIfAbsent and findByContentHash are null`() {
            // Exercise the private persistGenerated method directly via reflection so the
            // IllegalStateException itself (not just its swallowed effect) is asserted,
            // matching plan item 5 precisely.
            every {
                persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
            } returns null
            every { generatedQuestionRepository.findByContentHash(any()) } returns null

            val response = generatedResponse()
            val method: Method = QuestionBankService::class.java.getDeclaredMethod(
                "persistGenerated", GeneratedQuestionResponse::class.java, UUID::class.java, Set::class.java
            )
            method.isAccessible = true

            assertThatThrownBy {
                try {
                    method.invoke(service, response, userId, emptySet<UUID>())
                } catch (e: java.lang.reflect.InvocationTargetException) {
                    throw e.targetException
                }
            }.isInstanceOf(IllegalStateException::class.java)
        }
    }

    // ── Questions that must not be served again ─────────────────────

    @Nested
    inner class ExcludedQuestions {

        /** Every generated question collides with [existing]. */
        private fun collideWith(existing: GeneratedQuestion) {
            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any())
            } answers { generatedResponse() }
            every {
                persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
            } returns null
            every { generatedQuestionRepository.findByContentHash(any()) } returns existing
        }

        private val existing = bankRow().copy(answerCheck = GeneratedQuestion.ANSWER_CHECK_PASSED)

        private fun ask(count: Int = 1, excludeIds: List<UUID> = emptyList()) =
            service.getQuestions("Pharmacology", "mc", "medium", userId, count, excludeIds = excludeIds)

        @Test
        fun `the bank lookup is given the excluded ids`() {
            val excluded = UUID.randomUUID()
            val given = slot<Array<UUID>>()
            every {
                generatedQuestionRepository.findUnattemptedForUser(any(), any(), any(), any(), any(), capture(given), any(), any())
            } returns emptyList()
            collideWith(existing)

            ask(excludeIds = listOf(excluded))

            assertThat(given.captured).containsExactly(excluded)
        }

        @Test
        fun `a collision with an unseen row serves that row`() {
            stubNoBankRows()
            collideWith(existing)

            assertThat(ask().map { it.id }).containsExactly(existing.id.toString())
        }

        @Test
        fun `a collision with an excluded row is skipped`() {
            stubNoBankRows()
            collideWith(existing)

            assertThat(ask(excludeIds = listOf(existing.id))).isEmpty()
        }

        @Test
        fun `a collision with an attempted row is skipped`() {
            stubNoBankRows()
            collideWith(existing)
            every { questionAttemptRepository.findByUserIdAndQuestionId(userId, existing.id) } returns
                listOf(QuestionAttempt(userId = userId, questionId = existing.id, correct = true))

            assertThat(ask()).isEmpty()
        }

        @Test
        fun `one call never returns a row twice`() {
            every {
                generatedQuestionRepository.findUnattemptedForUser(any(), any(), any(), any(), any(), any(), any(), any())
            } returns listOf(existing)
            every { persistence.bumpUsage(any()) } returns Unit
            collideWith(existing)

            assertThat(ask(count = 3).map { it.id }).containsExactly(existing.id.toString())

            stubNoBankRows()
            assertThat(ask(count = 3).map { it.id }).containsExactly(existing.id.toString())
        }
    }

    @Nested
    inner class Fallback {

        @Test
        fun `serves the row found, counting its use, without generating`() {
            val row = bankRow()
            val names = listOf("Pharmacological Therapies", "Pharmacological and Parenteral Therapies")
            every {
                generatedQuestionRepository.findFallbackForUser(listOf("a") + names, names, "hard", userId)
            } returns row
            every { persistence.bumpUsage(any()) } returns Unit

            val served = service.findFallbackQuestion(listOf("a", names[1]), names[1], "hard", userId)

            assertThat(served?.id).isEqualTo(row.id.toString())
            verify { persistence.bumpUsage(listOf(row.id)) }
            verify(exactly = 0) { questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any()) }
        }

        @Test
        fun `is null when there is no row`() {
            every { generatedQuestionRepository.findFallbackForUser(any(), any(), any(), any()) } returns null

            assertThat(service.findFallbackQuestion(listOf("a"), "a", "easy", userId)).isNull()
        }

        @Test
        fun `a repeat excludes only the last shown, counting its use, without generating`() {
            val row = bankRow()
            val last = UUID.randomUUID()
            val excluded = slot<Array<UUID>>()
            every {
                generatedQuestionRepository.findUnattemptedForUser(
                    listOf("Pharmacology"), "mc", "medium", userId, 1, capture(excluded), null, null
                )
            } returns listOf(row)
            every { persistence.bumpUsage(any()) } returns Unit

            val served = service.findRepeatQuestion("Pharmacology", "mc", "medium", userId, last)

            assertThat(served?.id).isEqualTo(row.id.toString())
            assertThat(excluded.captured).containsExactly(last)
            verify { persistence.bumpUsage(listOf(row.id)) }
            verify(exactly = 0) { questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any()) }
        }
    }

    // ── 6. usage_count / last_used_at bump ──────────────────────────

    @Nested
    inner class UsageBump {

        @Test
        fun `served bank rows trigger bumpUsage with exactly those ids`() {
            val rows = listOf(bankRow(), bankRow(), bankRow())
            val idsSlot = slot<List<UUID>>()
            every {
                generatedQuestionRepository.findUnattemptedForUser(any(), any(), any(), any(), any(), any(), any(), any())
            } returns rows
            every { persistence.bumpUsage(capture(idsSlot)) } returns Unit

            service.getQuestions("Pharmacology", "mc", "medium", userId, 3)

            assertThat(idsSlot.captured).containsExactlyInAnyOrderElementsOf(rows.map { it.id })
            verify(exactly = 1) { persistence.bumpUsage(any()) }
        }

        @Test
        fun `no served bank rows means bumpUsage is skipped`() {
            stubNoBankRows()
            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any())
            } returns generatedResponse()
            every {
                persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
            } returns UUID.randomUUID()

            service.getQuestions("Pharmacology", "mc", "medium", userId, 1)

            verify(exactly = 0) { persistence.bumpUsage(any()) }
        }
    }

    // ── 7. computeContentHash / normalizeForHash ────────────────────

    @Nested
    inner class ContentHashNormalization {

        private fun normalize(value: String): String {
            val method = QuestionBankService::class.java.getDeclaredMethod("normalizeForHash", String::class.java)
            method.isAccessible = true
            return method.invoke(service, value) as String
        }

        private fun contentHash(topic: String, type: String, stem: String): String {
            val method = QuestionBankService::class.java.getDeclaredMethod(
                "computeContentHash", String::class.java, String::class.java, String::class.java
            )
            method.isAccessible = true
            return method.invoke(service, topic, type, stem) as String
        }

        @Test
        fun `normalizeForHash lowercases the stem`() {
            assertThat(normalize("UPPER CASE STEM")).isEqualTo("upper case stem")
        }

        @Test
        fun `normalizeForHash folds smart quotes to straight quotes`() {
            assertThat(normalize("What’s the patient’s status?"))
                .isEqualTo(normalize("What's the patient's status?"))
        }

        @Test
        fun `normalizeForHash folds en and em dashes to a hyphen`() {
            assertThat(normalize("Pre–op vs. post—op care"))
                .isEqualTo(normalize("Pre-op vs. post-op care"))
        }

        @Test
        fun `normalizeForHash strips bold markdown markers`() {
            assertThat(normalize("**Bold** drug name")).isEqualTo("bold drug name")
        }

        @Test
        fun `normalizeForHash strips italic markdown markers`() {
            assertThat(normalize("_Italic_ instructions")).isEqualTo("italic instructions")
        }

        @Test
        fun `normalizeForHash strips inline code backticks`() {
            assertThat(normalize("Use `metoprolol` now")).isEqualTo("use metoprolol now")
        }

        @Test
        fun `normalizeForHash collapses runs of whitespace to a single space`() {
            assertThat(normalize("Multiple   spaces between words")).isEqualTo("multiple spaces between words")
        }

        @Test
        fun `normalizeForHash collapses embedded tabs and newlines to a single space`() {
            assertThat(normalize("Spaces\tand\nnewlines here")).isEqualTo("spaces and newlines here")
        }

        @Test
        fun `normalizeForHash trims a run of trailing periods`() {
            assertThat(normalize("Trailing punctuation noise...")).isEqualTo("trailing punctuation noise")
        }

        @Test
        fun `normalizeForHash trims a run of trailing exclamation marks`() {
            assertThat(normalize("Trailing punctuation noise!!!")).isEqualTo("trailing punctuation noise")
        }

        @Test
        fun `computeContentHash collapses smart-quote variants of the same stem to the same hash`() {
            val plain = contentHash("Pharmacology", "mc", "What is the patient's priority need?")
            val smartQuotes = contentHash("Pharmacology", "mc", "What is the patient’s priority need?")

            assertThat(smartQuotes).isEqualTo(plain)
        }

        @Test
        fun `computeContentHash collapses markdown-marker variants of the same stem to the same hash`() {
            val plain = contentHash("Pharmacology", "mc", "What is the patient's priority need?")
            val withMarkdown = contentHash("Pharmacology", "mc", "What is the **patient's** priority `need`?")

            assertThat(withMarkdown).isEqualTo(plain)
        }

        @Test
        fun `computeContentHash collapses whitespace variants of the same stem to the same hash`() {
            val plain = contentHash("Pharmacology", "mc", "What is the patient's priority need?")
            val withWhitespaceNoise = contentHash("Pharmacology", "mc", "What   is the patient's\npriority need?")

            assertThat(withWhitespaceNoise).isEqualTo(plain)
        }

        @Test
        fun `genuinely different stems hash differently`() {
            val first = contentHash("Pharmacology", "mc", "What is the priority nursing action for this patient?")
            val second = contentHash("Pharmacology", "mc", "Which laboratory value requires immediate follow-up?")

            assertThat(first).isNotEqualTo(second)
        }

        @Test
        fun `different topic or type also changes the hash even with identical stem`() {
            val stem = "What is the priority nursing action?"
            val mcHash = contentHash("Pharmacology", "mc", stem)
            val sataHash = contentHash("Pharmacology", "sata", stem)
            val otherTopicHash = contentHash("Cardiology", "mc", stem)

            assertThat(mcHash).isNotEqualTo(sataHash)
            assertThat(mcHash).isNotEqualTo(otherTopicHash)
        }
    }

    // ── 8. buildCorrectAnswer ────────────────────────────────────────

    @Nested
    inner class BuildCorrectAnswer {

        @Test
        fun `mc question yields correctOptionIds only`() {
            val response = generatedResponse(
                type = "mc",
                options = listOf(
                    QuestionOptionDTO("A", "Right", true),
                    QuestionOptionDTO("B", "Wrong", false),
                    QuestionOptionDTO("C", "Wrong", false),
                    QuestionOptionDTO("D", "Wrong", false)
                )
            )

            val result = buildCorrectAnswer(response)

            assertThat(result).containsOnlyKeys("correctOptionIds")
            assertThat(result["correctOptionIds"]).isEqualTo(listOf("A"))
        }

        @Test
        fun `sata question yields correctOptionIds with multiple entries`() {
            val response = generatedResponse(
                type = "sata",
                options = listOf(
                    QuestionOptionDTO("A", "Right", true),
                    QuestionOptionDTO("B", "Right", true),
                    QuestionOptionDTO("C", "Wrong", false),
                    QuestionOptionDTO("D", "Right", true),
                    QuestionOptionDTO("E", "Wrong", false),
                    QuestionOptionDTO("F", "Wrong", false)
                )
            )

            val result = buildCorrectAnswer(response)

            assertThat(result).containsOnlyKeys("correctOptionIds")
            @Suppress("UNCHECKED_CAST")
            assertThat(result["correctOptionIds"] as List<String>).containsExactly("A", "B", "D")
        }

        @Test
        fun `dosage question without an explicit tolerance defaults the calculation tolerance to zero`() {
            val response = generatedResponse(
                type = "dosage",
                options = listOf(QuestionOptionDTO("A", "25 mL/hr", true)),
                calculation = CalculationDTO(
                    formula = "Dose / Concentration x Volume",
                    correctAnswer = 25.0,
                    unit = "mL/hr",
                    tolerance = null
                )
            )

            val result = buildCorrectAnswer(response)

            assertThat(result).containsOnlyKeys("correctOptionIds", "calculation")
            @Suppress("UNCHECKED_CAST")
            val calculation = result["calculation"] as Map<String, Any>
            assertThat(calculation["formula"]).isEqualTo("Dose / Concentration x Volume")
            assertThat(calculation["correctAnswer"]).isEqualTo(25.0)
            assertThat(calculation["unit"]).isEqualTo("mL/hr")
            assertThat(calculation["tolerance"]).isEqualTo(0.0)
        }

        @Test
        fun `dosage question with explicit tolerance preserves the provided value`() {
            val response = generatedResponse(
                type = "dosage",
                options = listOf(QuestionOptionDTO("A", "25 mL/hr", true)),
                calculation = CalculationDTO(
                    formula = "Dose / Concentration x Volume",
                    correctAnswer = 25.0,
                    unit = "mL/hr",
                    tolerance = 0.5
                )
            )

            val result = buildCorrectAnswer(response)

            @Suppress("UNCHECKED_CAST")
            val calculation = result["calculation"] as Map<String, Any>
            assertThat(calculation["tolerance"]).isEqualTo(0.5)
        }
    }

    @Nested
    inner class GenerationDeadline {

        private val clock = MutableClock()

        @BeforeEach
        fun useClock() {
            service.clock = clock
        }

        private fun MockKMatcherScope.generate() =
            questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any())

        private fun getQuestions(count: Int, secondsLeft: Long) = service.getQuestions(
            "Pharmacology", "mc", "medium", userId, count, clock.now.plusSeconds(secondsLeft)
        )

        private fun stubInsert() {
            every {
                persistence.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
            } answers { firstArg() }
        }

        @Test
        fun `a passed deadline still serves bank rows but generates nothing`() {
            val row = bankRow()
            every {
                generatedQuestionRepository.findUnattemptedForUser(any(), any(), any(), any(), any(), any(), any(), any())
            } returns listOf(row)
            every { persistence.bumpUsage(any()) } returns Unit

            assertThat(getQuestions(3, -1).map { it.id }).containsExactly(row.id.toString())

            verify(exactly = 0) { generate() }
        }

        @Test
        fun `a question is started only with at least 50 seconds left`() {
            stubNoBankRows()
            stubInsert()
            every { generate() } answers { generatedResponse() }

            assertThat(getQuestions(1, 49)).isEmpty()
            verify(exactly = 0) { generate() }

            assertThat(getQuestions(1, 50)).hasSize(1)
            verify(exactly = 1) { generate() }
        }

        @Test
        fun `no further question is started once too little time remains`() {
            stubNoBankRows()
            stubInsert()
            every { generate() } answers {
                clock.advance(20)
                generatedResponse()
            }

            assertThat(getQuestions(3, 60)).hasSize(1)

            verify(exactly = 1) { generate() }
        }

        @Test
        fun `a rejected question is not replaced when too little time remains`() {
            stubNoBankRows()
            every { generate() } answers {
                clock.advance(20)
                throw AnswerCheckFailedException()
            }

            assertThat(getQuestions(1, 60)).isEmpty()

            verify(exactly = 1) { generate() }
        }

        @Test
        fun `generation is given the request's deadline, 110 seconds out by default`() {
            stubNoBankRows()
            stubInsert()
            val deadlines = mutableListOf<Instant?>()
            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), captureNullable(deadlines))
            } answers { generatedResponse() }

            getQuestions(1, 80)
            assertThat(deadlines.single()).isEqualTo(clock.now.plusSeconds(80))

            deadlines.clear()
            val before = Instant.now()
            service.getQuestions("Pharmacology", "mc", "medium", userId, 1)

            assertThat(deadlines.single()).isBetween(before.plusSeconds(110), Instant.now().plusSeconds(110))
        }
    }

    // ── Drug rotation ───────────────────────────────────────────────

    @Nested
    inner class SavedDrug {

        @BeforeEach
        fun generatesMetformin() {
            stubNoBankRows()
            every {
                questionGenerationService.generateQuestion(any(), any(), any(), any(), any(), any(), any())
            } returns generatedResponse().copy(drug = "metformin")
        }

        private fun stubInsert(id: UUID?) = every {
            persistence.insertIfAbsent(
                any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), "metformin"
            )
        } returns id

        @Test
        fun `a new row is saved with its drug, which the rotation is told of`() {
            stubInsert(UUID.randomUUID())

            assertThat(service.getQuestions("Pharmacology", "mc", "medium", userId, 1)).hasSize(1)

            verify(exactly = 1) { drugRotation.release("metformin") }
        }

        @Test
        fun `a question already in the bank adds nothing to its drug`() {
            val existing = bankRow().copy(answerCheck = GeneratedQuestion.ANSWER_CHECK_PASSED)
            stubInsert(null)
            every { generatedQuestionRepository.findByContentHash(any()) } returns existing

            assertThat(service.getQuestions("Pharmacology", "mc", "medium", userId, 1).single().id)
                .isEqualTo(existing.id.toString())

            verify(exactly = 0) { drugRotation.release(any()) }
        }
    }
}
