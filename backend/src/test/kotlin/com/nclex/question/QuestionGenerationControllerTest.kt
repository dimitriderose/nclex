package com.nclex.question

import com.nclex.model.FlagCategory
import com.nclex.model.FlaggedQuestion
import io.mockk.*
import jakarta.servlet.http.HttpServletRequest
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Nested
import org.junit.jupiter.api.Test
import java.util.UUID

class QuestionGenerationControllerTest {

    private val questionBankService: com.nclex.question.QuestionBankService = mockk()
    private val generatedQuestionRepository: com.nclex.repository.GeneratedQuestionRepository = mockk()
    private val questionAttemptRepository: com.nclex.repository.QuestionAttemptRepository = mockk()
    private val flaggedQuestionRepository: com.nclex.repository.FlaggedQuestionRepository = mockk()
    private val userStatsRepository: com.nclex.repository.UserStatsRepository = mockk()
    private val httpRequest: HttpServletRequest = mockk()

    private lateinit var controller: QuestionGenerationController
    private val userId = UUID.randomUUID()

    @BeforeEach
    fun setUp() {
        controller = QuestionGenerationController(
            questionBankService,
            generatedQuestionRepository,
            questionAttemptRepository,
            WrongAnswerFlagger(flaggedQuestionRepository),
            userStatsRepository
        )
        every { userStatsRepository.findByUserIdForUpdate(userId) } returns null
        every {
            questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any())
        } returns emptyList()
    }

    private fun mockAuth() {
        every { httpRequest.getAttribute("userId") } returns userId
    }

    private fun createQuestionResponse(
        type: String = "mc",
        topic: String = "Pharmacology"
    ) = GeneratedQuestionResponse(
        id = UUID.randomUUID().toString(),
        type = type,
        stem = "Test question",
        options = listOf(
            QuestionOptionDTO("A", "Option A", true),
            QuestionOptionDTO("B", "Option B", false)
        ),
        rationale = "Test rationale",
        ncjmmStep = "recognize_cues",
        ncjmmValidated = true,
        topic = topic,
        subtopic = null,
        difficulty = "medium",
        source = "Generated",
        sourceKey = "pharm",
        partialCredit = null,
        calculation = null,
        createdAt = "2024-01-01"
    )

    // ── generateQuestion ───────────────────────────────────────────

    @Nested
    inner class GenerateQuestion {

        @Test
        fun `missing userId throws UnauthorizedException`() {
            // extractUserId's `else` branch (current contract — see QuestionGenerationController):
            // a null/non-UUID/non-UUID-string "userId" attribute is unauthenticated, not a
            // server bug, so it 401s via UnauthorizedException rather than 500ing via
            // IllegalStateException("Missing userId") (the pre-bank-refactor contract).
            every { httpRequest.getAttribute("userId") } returns null

            val body = GenerateRequest(topic = "Pharm")
            assertThatThrownBy { controller.generateQuestion(body, httpRequest) }
                .isInstanceOf(com.nclex.exception.UnauthorizedException::class.java)
        }

        private fun bankReturns(vararg questions: GeneratedQuestionResponse) {
            every {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any())
            } returns questions.toList()
        }

        @Test
        fun `successful generation returns 200`() {
            mockAuth()
            bankReturns(createQuestionResponse())

            val result = controller.generateQuestion(GenerateRequest(topic = "Pharm"), httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body!!.stem).isEqualTo("Test question")
        }

        @Test
        fun `asks the bank for one question with the request's params`() {
            mockAuth()
            bankReturns(createQuestionResponse())

            controller.generateQuestion(
                GenerateRequest(topic = "Cardio", questionType = "sata", difficulty = "hard"),
                httpRequest
            )

            verify { questionBankService.getQuestions("Cardio", "sata", "hard", userId, 1, any(), any()) }
        }

        @Test
        fun `null difficulty defaults to medium`() {
            mockAuth()
            bankReturns(createQuestionResponse())

            controller.generateQuestion(GenerateRequest(topic = "Pharm", difficulty = null), httpRequest)

            verify { questionBankService.getQuestions(any(), any(), eq("medium"), any(), any(), any(), any()) }
        }

        @Test
        fun `an empty bank result fails without generating an unsaved question`() {
            mockAuth()

            assertThatThrownBy { controller.generateQuestion(GenerateRequest(topic = "Pharm"), httpRequest) }
                .isInstanceOf(com.nclex.exception.ExternalServiceException::class.java)
                .hasMessage("Could not generate a question. Please try again.")

        }
    }

    // ── generateBatch ──────────────────────────────────────────────

    @Nested
    inner class GenerateBatch {

        @Test
        fun `missing userId throws UnauthorizedException`() {
            // Same extractUserId contract as GenerateQuestion's equivalent test — see its comment.
            every { httpRequest.getAttribute("userId") } returns null

            val body = BatchGenerateRequest(topics = listOf("Pharm"))
            assertThatThrownBy { controller.generateBatch(body, httpRequest) }
                .isInstanceOf(com.nclex.exception.UnauthorizedException::class.java)
        }

        @Test
        fun `successful batch returns list`() {
            // Bank-first (current contract): generateBatch groups consecutive same
            // (topic, type) indices and delegates to questionBankService.getQuestions per
            // group — it no longer calls questionGenerationService.generateBatch directly
            // (was: stubbing service.generateBatch, which the controller never invokes now).
            mockAuth()
            every {
                questionBankService.getQuestions("Pharm", "mc", "medium", userId, 1, any(), any())
            } returns listOf(createQuestionResponse(topic = "Pharm"))
            every {
                questionBankService.getQuestions("Cardio", "mc", "medium", userId, 1, any(), any())
            } returns listOf(createQuestionResponse(topic = "Cardio"))

            val body = BatchGenerateRequest(topics = listOf("Pharm", "Cardio"), count = 2)
            val result = controller.generateBatch(body, httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body).hasSize(2)
        }

        @Test
        fun `a background batch is passed on as one`() {
            mockAuth()
            every {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any(), any(), background = true)
            } returns emptyList()

            controller.generateBatch(BatchGenerateRequest(topics = listOf("t"), count = 1, background = true), httpRequest)

            verify {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any(), any(), background = true)
            }
        }

        @Test
        fun `null difficulty defaults to medium`() {
            mockAuth()
            every {
                questionBankService.getQuestions(any(), any(), eq("medium"), any(), any(), any(), any())
            } returns emptyList()

            val body = BatchGenerateRequest(topics = listOf("t"), difficulty = null)
            controller.generateBatch(body, httpRequest)

            verify { questionBankService.getQuestions(any(), any(), eq("medium"), any(), any(), any(), any()) }
        }

        @Test
        fun `all groups share one deadline 110 seconds out`() {
            mockAuth()
            val deadlines = mutableListOf<java.time.Instant?>()
            every { questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any()) } answers {
                deadlines.add(arg(5))
                emptyList()
            }

            val before = java.time.Instant.now()
            controller.generateBatch(BatchGenerateRequest(topics = listOf("a", "b"), count = 2), httpRequest)
            val after = java.time.Instant.now()

            assertThat(deadlines).hasSize(2)
            assertThat(deadlines.toSet()).hasSize(1)
            assertThat(deadlines.first()).isBetween(before.plusSeconds(110), after.plusSeconds(110))
        }
    }

    // ── savedOnly ──────────────────────────────────────────────────

    @Nested
    inner class SavedOnlyBatch {

        private val asked = mutableListOf<Triple<String, String, Int>>()

        /** A bank holding [saved] questions of each type, which honours the excluded ids. */
        private fun bankHolds(vararg saved: Pair<String, Int>) {
            val bank = saved.associate { (type, n) -> type to List(n) { createQuestionResponse(type = type) } }
            every {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any(), any(), any(), savedOnly = true)
            } answers {
                val type = secondArg<String>()
                val count = arg<Int>(4)
                val excluded = arg<List<UUID>>(6)
                asked.add(Triple(firstArg(), type, count))
                bank[type].orEmpty().filter { UUID.fromString(it.id) !in excluded }.take(count)
            }
        }

        private fun batch(vararg types: String, count: Int = 5): List<GeneratedQuestionResponse> {
            mockAuth()
            val body = BatchGenerateRequest(
                topics = listOf("t"), questionTypes = types.toList(), count = count, savedOnly = true
            )
            return controller.generateBatch(body, httpRequest).body!!
        }

        @Test
        fun `one type is asked for once, and may give nothing`() {
            bankHolds()

            assertThat(batch("mc")).isEmpty()
            assertThat(asked).containsExactly(Triple("t", "mc", 5))
        }

        @Test
        fun `what one type lacks is not made up from another`() {
            bankHolds("sata" to 9)

            val result = batch("mc", "sata", "dosage", "pharmacology")

            assertThat(result.map { it.type }).containsExactly("sata")
            assertThat(asked.map { it.second }).containsExactly("mc", "sata", "dosage", "pharmacology", "mc")
        }
    }

    // ── excludeIds ─────────────────────────────────────────────────

    @Nested
    inner class ExcludedQuestions {

        private val excluded = UUID.randomUUID()

        private fun recordExclusions(vararg served: GeneratedQuestionResponse): List<List<UUID>> {
            val calls = mutableListOf<List<UUID>>()
            var next = 0
            every { questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any()) } answers {
                calls.add(arg(6))
                listOfNotNull(served.getOrNull(next++))
            }
            return calls
        }

        @Test
        fun `a single request passes them on, without nulls`() {
            mockAuth()
            val calls = recordExclusions(createQuestionResponse())

            controller.generateQuestion(GenerateRequest(topic = "t", excludeIds = listOf(excluded, null)), httpRequest)

            assertThat(calls).containsExactly(listOf(excluded))
        }

        @Test
        fun `with nothing new, repeats one other than the last shown`() {
            mockAuth()
            val repeat = createQuestionResponse()
            val last = UUID.randomUUID()
            every { questionBankService.findRepeatQuestion("t", "mc", "medium", userId, last) } returns repeat

            val result = controller.generateQuestion(
                GenerateRequest(topic = "t", excludeIds = listOf(excluded, last, null)), httpRequest
            )

            assertThat(result.body).isEqualTo(repeat)
        }

        @Test
        fun `the batch does not repeat`() {
            mockAuth()

            val result = controller.generateBatch(
                BatchGenerateRequest(topics = listOf("t"), count = 1, excludeIds = listOf(excluded)), httpRequest
            )

            assertThat(result.body).isEmpty()
            verify(exactly = 0) { questionBankService.findRepeatQuestion(any(), any(), any(), any(), any()) }
        }

        @Test
        fun `later batch groups also exclude what earlier groups chose`() {
            mockAuth()
            val first = createQuestionResponse()
            val second = createQuestionResponse()
            val calls = recordExclusions(first, second, createQuestionResponse())

            controller.generateBatch(
                BatchGenerateRequest(topics = listOf("a", "b"), count = 3, excludeIds = listOf(excluded)),
                httpRequest
            )

            assertThat(calls).containsExactly(
                listOf(excluded),
                listOf(excluded, UUID.fromString(first.id)),
                listOf(excluded, UUID.fromString(first.id), UUID.fromString(second.id))
            )
        }
    }

    // ── userId extraction edge cases ──────────────────────────────
    // extractUserId's actual contract (current production code — see
    // QuestionGenerationController.extractUserId): only a UUID instance, or a String
    // that parses as a UUID, authenticate; anything else (including arbitrary objects
    // like an Int, or a non-UUID-shaped String) 401s via UnauthorizedException. The
    // pre-bank-refactor "toString() whatever you get" fallback no longer exists —
    // these cases were rewritten to match (was: "non-null non-string userId calls
    // toString", asserting 42 -> "42" and a 200, which the current code rejects).

    @Nested
    inner class UserIdEdgeCases {

        @Test
        fun `non-UUID non-string userId attribute is unauthorized on generate`() {
            every { httpRequest.getAttribute("userId") } returns 42

            val body = GenerateRequest(topic = "Pharm")
            assertThatThrownBy { controller.generateQuestion(body, httpRequest) }
                .isInstanceOf(com.nclex.exception.UnauthorizedException::class.java)
        }

        @Test
        fun `non-UUID non-string userId attribute is unauthorized on batch`() {
            every { httpRequest.getAttribute("userId") } returns 42

            val body = BatchGenerateRequest(topics = listOf("t"))
            assertThatThrownBy { controller.generateBatch(body, httpRequest) }
                .isInstanceOf(com.nclex.exception.UnauthorizedException::class.java)
        }

        @Test
        fun `non-UUID-shaped string userId attribute is unauthorized`() {
            every { httpRequest.getAttribute("userId") } returns "not-a-uuid"

            val body = GenerateRequest(topic = "Pharm")
            assertThatThrownBy { controller.generateQuestion(body, httpRequest) }
                .isInstanceOf(com.nclex.exception.UnauthorizedException::class.java)
        }

        @Test
        fun `UUID-shaped string userId attribute authenticates`() {
            val uuidString = userId.toString()
            every { httpRequest.getAttribute("userId") } returns uuidString
            every {
                questionBankService.getQuestions("Pharm", "mc", "medium", userId, 1, any(), any())
            } returns listOf(createQuestionResponse())

            val body = GenerateRequest(topic = "Pharm")
            val result = controller.generateQuestion(body, httpRequest)
            assertThat(result.statusCode.value()).isEqualTo(200)
        }
    }

    // ── recordAttempt ──────────────────────────────────────────────
    // Phase 4: POST /{id}/attempt records a per-user attempt against a bank question and
    // (per WrongAnswerFlagger) auto-creates a WRONG-category
    // flag — idempotently per (user, question) — when the answer is incorrect.

    @Nested
    inner class RecordAttempt {

        private val questionId = UUID.randomUUID()

        private fun createGeneratedQuestion(
            id: UUID = questionId,
            topic: String = "Pharmacology"
        ) = com.nclex.model.GeneratedQuestion(
            id = id,
            topic = topic,
            questionType = "mc",
            difficulty = "medium",
            ncjmmStep = "recognize_cues",
            stem = "Test stem",
            options = listOf(mapOf("id" to "A", "text" to "Option A", "isCorrect" to true)),
            correctAnswer = mapOf("id" to "A"),
            rationale = "Test rationale",
            contentHash = "hash-123"
        )

        private fun createAttempt(
            id: UUID = UUID.randomUUID(),
            qId: UUID = questionId,
            correct: Boolean = true,
            source: String = "practice"
        ) = com.nclex.model.QuestionAttempt(
            id = id,
            userId = userId,
            questionId = qId,
            correct = correct,
            source = source
        )

        @Test
        fun `successful attempt returns 201 with attempt fields`() {
            mockAuth()
            val question = createGeneratedQuestion()
            val saved = createAttempt(correct = true)

            every { generatedQuestionRepository.findById(questionId) } returns java.util.Optional.of(question)
            every { questionAttemptRepository.save(any()) } returns saved

            val body = RecordAttemptRequest(correct = true)
            val result = controller.recordAttempt(questionId, body, httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(201)
            assertThat(result.body!!["id"]).isEqualTo(saved.id)
            assertThat(result.body!!["questionId"]).isEqualTo(saved.questionId)
            assertThat(result.body!!["correct"]).isEqualTo(true)
            assertThat(result.body!!["source"]).isEqualTo("practice")
            assertThat(result.body!!["attemptedAt"]).isEqualTo(saved.attemptedAt.toString())
        }

        private fun mockQuestion() {
            mockAuth()
            every { generatedQuestionRepository.findById(questionId) } returns
                java.util.Optional.of(createGeneratedQuestion())
        }

        private val sentAt = java.time.Instant.parse("2026-12-20T12:00:00.123Z")

        private fun savedAttempt(body: RecordAttemptRequest): com.nclex.model.QuestionAttempt {
            mockQuestion()
            val saved = slot<com.nclex.model.QuestionAttempt>()
            every { questionAttemptRepository.save(capture(saved)) } answers { firstArg() }
            every { flaggedQuestionRepository.existsByUserIdAndQuestionIdAndCategory(any(), any(), any()) } returns true

            val result = controller.recordAttempt(questionId, body, httpRequest)

            assertThat(result.body!!["credit"]).isEqualTo(saved.captured.credit)
            return saved.captured
        }

        @Test
        fun `part credit is stored and the question goes to review`() {
            val attempt = savedAttempt(RecordAttemptRequest(correct = false, credit = 2.0 / 3))

            assertThat(attempt.credit).isEqualTo(2.0 / 3)
            verify { flaggedQuestionRepository.existsByUserIdAndQuestionIdAndCategory(userId, questionId, any()) }
        }

        @Test
        fun `a missing credit follows correct`() {
            assertThat(savedAttempt(RecordAttemptRequest(correct = true)).credit).isEqualTo(1.0)
            assertThat(savedAttempt(RecordAttemptRequest(correct = false)).credit).isEqualTo(0.0)
        }

        @Test
        fun `credit must be from 0 to 1 and agree with correct`() {
            val validator = jakarta.validation.Validation.buildDefaultValidatorFactory().validator
            fun valid(correct: Boolean, credit: Double?) =
                validator.validate(RecordAttemptRequest(correct = correct, credit = credit)).isEmpty()

            assertThat(listOf(valid(true, 1.0), valid(false, 0.0), valid(false, 0.5), valid(false, null)))
                .containsOnly(true)
            assertThat(listOf(valid(true, 0.5), valid(false, 1.0), valid(false, -0.5), valid(true, 2.0)))
                .containsOnly(false)
        }

        @Test
        fun `sent attemptedAt is stored`() {
            mockQuestion()
            val saved = slot<com.nclex.model.QuestionAttempt>()
            every {
                questionAttemptRepository.findFirstByUserIdAndQuestionIdAndAttemptedAt(userId, questionId, sentAt)
            } returns null
            every { questionAttemptRepository.save(capture(saved)) } answers { firstArg() }

            val result = controller.recordAttempt(
                questionId, RecordAttemptRequest(correct = true, attemptedAt = sentAt), httpRequest
            )

            assertThat(result.statusCode.value()).isEqualTo(201)
            assertThat(saved.captured.attemptedAt).isEqualTo(sentAt)
            assertThat(result.body!!["attemptedAt"]).isEqualTo(sentAt.toString())
        }

        @Test
        fun `future attemptedAt is replaced with now`() {
            mockQuestion()
            val saved = slot<com.nclex.model.QuestionAttempt>()
            every { questionAttemptRepository.save(capture(saved)) } answers { firstArg() }
            val before = java.time.Instant.now()

            controller.recordAttempt(
                questionId,
                RecordAttemptRequest(correct = true, attemptedAt = before.plusSeconds(3600)),
                httpRequest
            )

            assertThat(saved.captured.attemptedAt).isBetween(before, java.time.Instant.now())
        }

        @Test
        fun `attemptedAt from a clock slightly ahead is kept as sent`() {
            mockQuestion()
            val saved = slot<com.nclex.model.QuestionAttempt>()
            every { questionAttemptRepository.save(capture(saved)) } answers { firstArg() }
            val ahead = java.time.Instant.now().plusSeconds(60).truncatedTo(java.time.temporal.ChronoUnit.MILLIS)

            every {
                questionAttemptRepository.findFirstByUserIdAndQuestionIdAndAttemptedAt(userId, questionId, ahead)
            } returns null

            controller.recordAttempt(questionId, RecordAttemptRequest(correct = true, attemptedAt = ahead), httpRequest)

            assertThat(saved.captured.attemptedAt).isEqualTo(ahead)
        }

        @Test
        fun `repeated attempt returns the existing one without saving`() {
            mockQuestion()
            val existing = createAttempt().copy(attemptedAt = sentAt)
            every {
                questionAttemptRepository.findFirstByUserIdAndQuestionIdAndAttemptedAt(userId, questionId, sentAt)
            } returns existing

            val result = controller.recordAttempt(
                questionId, RecordAttemptRequest(correct = true, attemptedAt = sentAt), httpRequest
            )

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body).isEqualTo(
                mapOf(
                    "id" to existing.id,
                    "questionId" to questionId,
                    "correct" to true, "credit" to 1.0,
                    "source" to "practice",
                    "attemptedAt" to sentAt.toString()
                )
            )
            verify(exactly = 0) { questionAttemptRepository.save(any()) }
        }

        @Test
        fun `user row is locked before looking for a repeat`() {
            mockQuestion()
            every {
                questionAttemptRepository.findFirstByUserIdAndQuestionIdAndAttemptedAt(userId, questionId, sentAt)
            } returns createAttempt().copy(attemptedAt = sentAt)

            controller.recordAttempt(questionId, RecordAttemptRequest(correct = true, attemptedAt = sentAt), httpRequest)

            verifyOrder {
                userStatsRepository.findByUserIdForUpdate(userId)
                questionAttemptRepository.findFirstByUserIdAndQuestionIdAndAttemptedAt(userId, questionId, sentAt)
            }
        }

        @Test
        fun `attempt without a time takes no lock`() {
            mockQuestion()
            every { questionAttemptRepository.save(any()) } answers { firstArg() }

            controller.recordAttempt(questionId, RecordAttemptRequest(correct = true), httpRequest)

            verify(exactly = 0) { userStatsRepository.findByUserIdForUpdate(any()) }
        }

        @Test
        fun `late or repeated wrong answer is still flagged`() {
            mockQuestion()
            every {
                questionAttemptRepository.findFirstByUserIdAndQuestionIdAndAttemptedAt(userId, questionId, sentAt)
            } returnsMany listOf(null, createAttempt(correct = false).copy(attemptedAt = sentAt))
            every { questionAttemptRepository.save(any()) } answers { firstArg() }
            every {
                flaggedQuestionRepository.existsByUserIdAndQuestionIdAndCategory(userId, questionId, FlagCategory.WRONG)
            } returns false
            every { flaggedQuestionRepository.save(any()) } answers { firstArg() }
            val body = RecordAttemptRequest(correct = false, attemptedAt = sentAt)

            repeat(2) { controller.recordAttempt(questionId, body, httpRequest) }

            // The repository says no flag exists both times, so both calls must create it
            verify(exactly = 2) { flaggedQuestionRepository.save(any()) }
        }

        @Test
        fun `correct answer does not auto-flag`() {
            mockAuth()
            val question = createGeneratedQuestion()
            val saved = createAttempt(correct = true)

            every { generatedQuestionRepository.findById(questionId) } returns java.util.Optional.of(question)
            every { questionAttemptRepository.save(any()) } returns saved

            val body = RecordAttemptRequest(correct = true)
            controller.recordAttempt(questionId, body, httpRequest)

            verify(exactly = 0) { flaggedQuestionRepository.save(any()) }
        }

        @Test
        fun `unknown question id throws NotFoundException and saves no attempt`() {
            mockAuth()
            every { generatedQuestionRepository.findById(questionId) } returns java.util.Optional.empty()

            val body = RecordAttemptRequest(correct = true)
            assertThatThrownBy { controller.recordAttempt(questionId, body, httpRequest) }
                .isInstanceOf(com.nclex.exception.NotFoundException::class.java)

            verify(exactly = 0) { questionAttemptRepository.save(any()) }
        }

        @Test
        fun `wrong answer auto-flags with WRONG category and question content`() {
            mockAuth()
            val question = createGeneratedQuestion(topic = "Cardiology")
            val saved = createAttempt(correct = false)
            val flagSlot = slot<FlaggedQuestion>()

            every { generatedQuestionRepository.findById(questionId) } returns java.util.Optional.of(question)
            every { questionAttemptRepository.save(any()) } returns saved
            every {
                flaggedQuestionRepository.existsByUserIdAndQuestionIdAndCategory(userId, question.id, FlagCategory.WRONG)
            } returns false
            every { flaggedQuestionRepository.save(capture(flagSlot)) } answers { firstArg() }

            val body = RecordAttemptRequest(correct = false)
            controller.recordAttempt(questionId, body, httpRequest)

            verify { flaggedQuestionRepository.save(any()) }
            val savedFlag = flagSlot.captured
            assertThat(savedFlag.category).isEqualTo(FlagCategory.WRONG)
            assertThat(savedFlag.questionId).isEqualTo(question.id)
            assertThat(savedFlag.userId).isEqualTo(userId)
            assertThat(savedFlag.topic).isEqualTo("Cardiology")
            assertThat(savedFlag.question["stem"]).isEqualTo(question.stem)
            assertThat(savedFlag.question["options"]).isEqualTo(question.options)
            assertThat(savedFlag.question["rationale"]).isEqualTo(question.rationale)
            assertThat(savedFlag.question["type"]).isEqualTo(question.questionType)
            assertThat(savedFlag.question["difficulty"]).isEqualTo(question.difficulty)
        }

        @Test
        fun `wrong dosage answer keeps the calculation on the flag`() {
            mockAuth()
            val calculation = mapOf("formula" to "D/H x Q", "correctAnswer" to 2.5, "unit" to "mL")
            val question = createGeneratedQuestion().copy(
                questionType = "dosage",
                correctAnswer = mapOf("calculation" to calculation)
            )
            val flagSlot = slot<FlaggedQuestion>()

            every { generatedQuestionRepository.findById(questionId) } returns java.util.Optional.of(question)
            every { questionAttemptRepository.save(any()) } returns createAttempt(correct = false)
            every {
                flaggedQuestionRepository.existsByUserIdAndQuestionIdAndCategory(userId, question.id, FlagCategory.WRONG)
            } returns false
            every { flaggedQuestionRepository.save(capture(flagSlot)) } answers { firstArg() }

            controller.recordAttempt(questionId, RecordAttemptRequest(correct = false), httpRequest)

            assertThat(flagSlot.captured.question["calculation"]).isEqualTo(calculation)
        }

        @Test
        fun `wrong answer does not duplicate flag when one already exists`() {
            mockAuth()
            val question = createGeneratedQuestion()
            val saved = createAttempt(correct = false)

            every { generatedQuestionRepository.findById(questionId) } returns java.util.Optional.of(question)
            every { questionAttemptRepository.save(any()) } returns saved
            every {
                flaggedQuestionRepository.existsByUserIdAndQuestionIdAndCategory(userId, question.id, FlagCategory.WRONG)
            } returns true

            val body = RecordAttemptRequest(correct = false)
            controller.recordAttempt(questionId, body, httpRequest)

            verify(exactly = 0) { flaggedQuestionRepository.save(any()) }
        }

        @Test
        fun `omitted source defaults to practice`() {
            mockAuth()
            val question = createGeneratedQuestion()
            val attemptSlot = slot<com.nclex.model.QuestionAttempt>()

            every { generatedQuestionRepository.findById(questionId) } returns java.util.Optional.of(question)
            every { questionAttemptRepository.save(capture(attemptSlot)) } answers { firstArg() }

            val body = RecordAttemptRequest(correct = true, source = null)
            controller.recordAttempt(questionId, body, httpRequest)

            assertThat(attemptSlot.captured.source).isEqualTo("practice")
        }

        @Test
        fun `explicit exam source passes through`() {
            mockAuth()
            val question = createGeneratedQuestion()
            val attemptSlot = slot<com.nclex.model.QuestionAttempt>()

            every { generatedQuestionRepository.findById(questionId) } returns java.util.Optional.of(question)
            every { questionAttemptRepository.save(capture(attemptSlot)) } answers { firstArg() }

            val body = RecordAttemptRequest(correct = true, source = "exam")
            controller.recordAttempt(questionId, body, httpRequest)

            assertThat(attemptSlot.captured.source).isEqualTo("exam")
        }

        @Test
        fun `missing userId throws UnauthorizedException without repo interaction`() {
            every { httpRequest.getAttribute("userId") } returns null

            val body = RecordAttemptRequest(correct = true)
            assertThatThrownBy { controller.recordAttempt(questionId, body, httpRequest) }
                .isInstanceOf(com.nclex.exception.UnauthorizedException::class.java)

            verify(exactly = 0) { generatedQuestionRepository.findById(any()) }
            verify(exactly = 0) { questionAttemptRepository.save(any()) }
            verify(exactly = 0) { flaggedQuestionRepository.save(any()) }
        }

        @Test
        fun `invalid userId string throws UnauthorizedException without repo interaction`() {
            every { httpRequest.getAttribute("userId") } returns "not-a-uuid"

            val body = RecordAttemptRequest(correct = true)
            assertThatThrownBy { controller.recordAttempt(questionId, body, httpRequest) }
                .isInstanceOf(com.nclex.exception.UnauthorizedException::class.java)

            verify(exactly = 0) { generatedQuestionRepository.findById(any()) }
            verify(exactly = 0) { questionAttemptRepository.save(any()) }
            verify(exactly = 0) { flaggedQuestionRepository.save(any()) }
        }
    }

    // ── difficulty validation ──────────────────────────────────────

    @Nested
    inner class DifficultyValidation {

        private val validator = jakarta.validation.Validation.buildDefaultValidatorFactory().validator

        private fun violations(difficulty: String?) = listOf(
            validator.validate(GenerateRequest(topic = "t", difficulty = difficulty)),
            validator.validate(BatchGenerateRequest(topics = listOf("t"), difficulty = difficulty))
        )

        @Test
        fun `easy, medium, hard and null are accepted`() {
            for (difficulty in listOf("easy", "medium", "hard", null)) {
                violations(difficulty).forEach { assertThat(it).isEmpty() }
            }
        }

        @Test
        fun `other values are rejected`() {
            for (difficulty in listOf("", "Hard", "very hard", "extreme", "easy|medium")) {
                violations(difficulty).forEach { found ->
                    assertThat(found).extracting<String> { it.propertyPath.toString() }.containsExactly("difficulty")
                }
            }
        }
    }

    // ── Focused practice ───────────────────────────────────────────

    @Nested
    inner class FocusedPractice {

        private val validator = jakarta.validation.Validation.buildDefaultValidatorFactory().validator

        private fun rejected(step: String? = null, subtopic: String? = null, topic: String = "t") = listOf(
            validator.validate(GenerateRequest(topic = topic, ncjmmStep = step, subtopic = subtopic)),
            validator.validate(BatchGenerateRequest(topics = listOf(topic), ncjmmStep = step, subtopic = subtopic))
        ).map { found -> found.map { it.propertyPath.toString() } }

        @Test
        fun `every step, no step and a sub-topic are accepted, as is any topic without a sub-topic`() {
            for (step in QuestionGenerationService.NCJMM_STEPS + null) {
                assertThat(rejected(step = step, subtopic = "Insulin")).containsOnly(emptyList())
            }
            assertThat(rejected(topic = QuestionBankService.ANY_TOPIC)).containsOnly(emptyList())
        }

        @Test
        fun `an unknown step, a long sub-topic, or a sub-topic with any topic is rejected`() {
            assertThat(rejected(step = "guess")).containsOnly(listOf("ncjmmStepKnown"))
            assertThat(rejected(subtopic = "x".repeat(101))).containsOnly(listOf("subtopic"))
            assertThat(rejected(subtopic = "Insulin", topic = QuestionBankService.ANY_TOPIC))
                .containsOnly(listOf("subtopicWithinATopic"))
        }

        @Test
        fun `generate passes the focus to the bank, also for a repeat`() {
            mockAuth()
            val last = UUID.randomUUID()
            val focus = QuestionFocus("take_action", "Insulin")
            every { questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any(), focus) } returns
                emptyList()
            every { questionBankService.findRepeatQuestion("t", "mc", "medium", userId, last, focus) } returns
                createQuestionResponse()

            controller.generateQuestion(
                GenerateRequest(topic = "t", ncjmmStep = "take_action", subtopic = "Insulin", excludeIds = listOf(last)),
                httpRequest
            )

            verify { questionBankService.getQuestions("t", "mc", "medium", userId, 1, any(), listOf(last), focus) }
        }

        @Test
        fun `a batch checks the sub-topic under every topic before any question is fetched`() {
            mockAuth()
            every { questionBankService.knownSubtopic("a", "Insulin") } returns "Insulin"
            every { questionBankService.knownSubtopic("b", "Insulin") } throws
                com.nclex.exception.ValidationException("no")

            assertThatThrownBy {
                controller.generateBatch(
                    BatchGenerateRequest(topics = listOf("a", "b"), subtopic = "Insulin"), httpRequest
                )
            }.isInstanceOf(com.nclex.exception.ValidationException::class.java)

            verify(exactly = 0) {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any(), any())
            }
        }

        @Test
        fun `subtopics lists the choices for a logged-in user`() {
            mockAuth()
            every { questionBankService.subtopicChoices("t") } returns listOf("Insulin")

            assertThat(controller.subtopics("t", httpRequest).body).containsExactly("Insulin")

            every { httpRequest.getAttribute("userId") } returns null
            assertThatThrownBy { controller.subtopics("t", httpRequest) }
                .isInstanceOf(com.nclex.exception.UnauthorizedException::class.java)
        }
    }

    // ── DTOs ───────────────────────────────────────────────────────

    @Nested
    inner class DTOs {

        @Test
        fun `GenerateRequest defaults`() {
            val req = GenerateRequest(topic = "t")
            assertThat(req.questionType).isEqualTo("mc")
            assertThat(req.difficulty).isEqualTo("medium")
            assertThat(req.ncjmmStep).isNull()
            assertThat(req.context).isNull()
        }

        @Test
        fun `BatchGenerateRequest defaults`() {
            val req = BatchGenerateRequest(topics = listOf("t"))
            assertThat(req.count).isEqualTo(5)
            assertThat(req.questionTypes).isEqualTo(listOf("mc"))
            assertThat(req.difficulty).isEqualTo("medium")
        }

        @Test
        fun `CalculationDTO fields`() {
            val calc = CalculationDTO("formula", 1.5, "mg", 0.1)
            assertThat(calc.formula).isEqualTo("formula")
            assertThat(calc.correctAnswer).isEqualTo(1.5)
            assertThat(calc.unit).isEqualTo("mg")
            assertThat(calc.tolerance).isEqualTo(0.1)
        }

        @Test
        fun `QuestionOptionDTO fields`() {
            val opt = QuestionOptionDTO("A", "text", true)
            assertThat(opt.id).isEqualTo("A")
            assertThat(opt.isCorrect).isTrue()
        }

        @Test
        fun `ValidationResult fields`() {
            val vr = ValidationResult(false, "analyze_cues", 0.8, "Should be analyze")
            assertThat(vr.isValid).isFalse()
            assertThat(vr.suggestedStep).isEqualTo("analyze_cues")
        }
    }
}
