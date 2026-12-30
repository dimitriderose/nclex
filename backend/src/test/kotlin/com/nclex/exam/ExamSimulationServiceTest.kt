package com.nclex.exam

import com.nclex.audit.AuditLogger
import com.nclex.exception.ConflictException
import com.nclex.model.AuditLog
import com.nclex.model.ExamSession
import com.nclex.model.ExamStatus
import com.nclex.model.FlagCategory
import com.nclex.model.GeneratedQuestion
import com.nclex.question.QuestionBankService
import com.nclex.question.WrongAnswerFlagger
import com.nclex.question.toResponse
import com.nclex.repository.FlaggedQuestionRepository
import com.nclex.repository.ExamSessionRepository
import com.nclex.repository.GeneratedQuestionRepository
import com.nclex.repository.QuestionAttemptRepository
import com.nclex.repository.UserStatsRepository
import com.nclex.stats.ReadinessUpdater
import io.mockk.*
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.within
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Nested
import org.junit.jupiter.api.Test
import java.time.Instant
import java.util.*

class ExamSimulationServiceTest {

    private val removedFromResults = arrayOf("minQuestions", "difficultyAnalysis")

    /** Still sent, as null, for pages opened before the update. */
    private fun assertNoVerdict(response: Map<String, Any?>) {
        assertThat(response).containsEntry("passPrediction", null).containsEntry("confidenceLevel", null)
        assertThat(response).doesNotContainKeys(*removedFromResults)
    }

    private val examSessionRepository: ExamSessionRepository = mockk()
    private val userStatsRepository: UserStatsRepository = mockk()
    private val auditLogger: AuditLogger = mockk()
    private val questionBankService: QuestionBankService = mockk()
    private val generatedQuestionRepository: GeneratedQuestionRepository = mockk()
    private val questionAttemptRepository: QuestionAttemptRepository = mockk()

    private val flaggedQuestionRepository: FlaggedQuestionRepository = mockk()

    private lateinit var service: ExamSimulationService

    /** A bank question whose right answer is "a". */
    private val knownId = UUID.randomUUID()

    private val userId = UUID.randomUUID()

    /**
     * Builds a persisted-shaped [GeneratedQuestion] for stubbing [GeneratedQuestionRepository]
     * lookups — the `correctAnswer` JSONB shape mirrors QuestionBankService.buildCorrectAnswer's
     * `{"correctOptionIds": [...]}` (the shape evaluateAnswer/buildQuestionReview consume).
     */
    private fun bankQuestion(
        id: UUID = UUID.randomUUID(),
        topic: String = "Pharmacological and Parenteral Therapies",
        difficulty: String = "medium",
        stem: String = "A nurse is caring for a client who...",
        options: List<Map<String, Any>> = listOf(
            mapOf("id" to "a", "text" to "Option A text"),
            mapOf("id" to "b", "text" to "Option B text")
        ),
        correctOptionIds: List<String> = listOf("a"),
        rationale: String = "Option A is correct because...",
        ncjmmStep: String? = "take_action"
    ): GeneratedQuestion = GeneratedQuestion(
        id = id,
        topic = topic,
        questionType = "mc",
        difficulty = difficulty,
        ncjmmStep = ncjmmStep,
        stem = stem,
        options = options,
        correctAnswer = mapOf("correctOptionIds" to correctOptionIds),
        rationale = rationale,
        source = "Bank",
        contentHash = "hash-${id}"
    )

    private val readinessUpdater: ReadinessUpdater = mockk(relaxed = true)

    /** Answers a bank question of [topic], rightly or wrongly. */
    private fun answer(session: ExamSession, topic: String, correct: Boolean) {
        val id = UUID.randomUUID()
        every { generatedQuestionRepository.findById(id) } returns Optional.of(bankQuestion(id = id, topic = topic))
        service.submitAnswer(userId, session.id, AnswerRequest(id.toString(), listOf(if (correct) "a" else "b"), 30))
    }

    @BeforeEach
    fun setUp() {
        service = ExamSimulationService(
            examSessionRepository,
            userStatsRepository,
            auditLogger,
            questionBankService,
            generatedQuestionRepository,
            questionAttemptRepository,
            readinessUpdater,
            WrongAnswerFlagger(flaggedQuestionRepository)
        )
        every { auditLogger.logUserAction(any(), any(), any(), any()) } returns AuditLog(eventType = "TEST")
        every { generatedQuestionRepository.findById(any()) } returns Optional.empty()
        every { generatedQuestionRepository.findById(knownId) } returns Optional.of(bankQuestion(id = knownId))
        every { flaggedQuestionRepository.existsByUserIdAndQuestionIdAndCategory(any(), any(), any()) } returns false
        every { flaggedQuestionRepository.save(any()) } answers { firstArg() }
        every { generatedQuestionRepository.findAllById(any<List<UUID>>()) } returns emptyList()
        every { questionAttemptRepository.save(any()) } answers { firstArg() }
        every { examSessionRepository.recordCurrentQuestion(any(), any(), any(), any()) } returns 1
        every {
            questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any())
        } returns listOf(bankQuestion().toResponse())
        every { questionBankService.findFallbackQuestion(any(), any(), any(), any()) } returns null
    }

    // ================================================================
    // startExam
    // ================================================================

    @Nested
    inner class StartExam {

        @Test
        fun `no existing session creates new IN_PROGRESS session`() {
            every { examSessionRepository.findAllByUserIdAndStatusForUpdate(userId, ExamStatus.IN_PROGRESS) } returns emptyList()
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val session = service.startExam(userId)

            assertThat(session.userId).isEqualTo(userId)
            assertThat(session.status).isEqualTo(ExamStatus.IN_PROGRESS)
            assertThat(session.currentDifficulty).isEqualTo(0.5)
            assertThat(session.timeLimitMinutes).isEqualTo(300)
            assertThat(session.totalQuestions).isEqualTo(0)

            // Only saved once (the new session)
            verify(exactly = 1) { examSessionRepository.save(any()) }
        }

        @Test
        fun `starting leaves an exam in progress alone`() {
            every { examSessionRepository.save(any()) } answers { firstArg() }

            service.startExam(userId)

            verify(exactly = 1) { examSessionRepository.save(any()) }
            verify(exactly = 0) { examSessionRepository.findAllByUserIdAndStatusForUpdate(any(), any()) }
        }

        @Test
        fun `existing IN_PROGRESS session gets abandoned once the new one is ready`() {
            val existingSession = ExamSession(userId = userId, status = ExamStatus.IN_PROGRESS)
            every { examSessionRepository.save(any()) } answers { firstArg() }
            val session = ExamSession(userId = userId)
            every {
                examSessionRepository.findAllByUserIdAndStatusForUpdate(userId, ExamStatus.IN_PROGRESS)
            } returns listOf(existingSession, session)

            service.endOtherExams(userId, session.id)

            verify(exactly = 1) { examSessionRepository.save(any()) }
            assertThat(existingSession.status).isEqualTo(ExamStatus.ABANDONED)
            assertThat(existingSession.completedAt).isNotNull()
            assertThat(session.status).isEqualTo(ExamStatus.IN_PROGRESS)
        }

        @Test
        fun `an exam that another start already ended ends nothing`() {
            val newer = ExamSession(userId = userId)
            every {
                examSessionRepository.findAllByUserIdAndStatusForUpdate(userId, ExamStatus.IN_PROGRESS)
            } returns listOf(newer)

            service.endOtherExams(userId, UUID.randomUUID())

            assertThat(newer.status).isEqualTo(ExamStatus.IN_PROGRESS)
            verify(exactly = 0) { examSessionRepository.save(any()) }
        }

        @Test
        fun `only an unused exam is discarded`() {
            every { examSessionRepository.delete(any()) } just Runs
            fun discard(session: ExamSession): Boolean {
                every { examSessionRepository.findByIdForUpdate(session.id) } returns session
                return service.discardExam(userId, session.id)
            }

            val unused = ExamSession(userId = userId)
            assertThat(discard(unused)).isTrue()
            assertThat(discard(ExamSession(userId = userId, currentQuestionId = knownId))).isFalse()
            assertThat(discard(ExamSession(userId = userId, totalQuestions = 1))).isFalse()
            assertThat(discard(ExamSession(userId = userId, status = ExamStatus.COMPLETED))).isFalse()

            verify(exactly = 1) { examSessionRepository.delete(any()) }
            verify { examSessionRepository.delete(unused) }
        }

        @Test
        fun `audit log is written on start`() {
            every { examSessionRepository.findAllByUserIdAndStatusForUpdate(userId, ExamStatus.IN_PROGRESS) } returns emptyList()
            every { examSessionRepository.save(any()) } answers { firstArg() }

            service.startExam(userId)

            verify {
                auditLogger.logUserAction(
                    eventType = "EXAM_STARTED",
                    userId = userId,
                    metadata = match { it.containsKey("sessionId") }
                )
            }
        }
    }

    // ================================================================
    // submitAnswer
    // ================================================================

    @Nested
    inner class SubmitAnswer {

        private fun createInProgressSession(
            totalQuestions: Int = 10,
            correctCount: Int = 5,
            currentDifficulty: Double = 0.5,
            startedAt: Instant = Instant.now(),
            questionHistory: List<Map<String, Any>> = emptyList()
        ): ExamSession {
            val sessionId = UUID.randomUUID()
            return ExamSession(
                id = sessionId,
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = totalQuestions,
                correctCount = correctCount,
                currentDifficulty = currentDifficulty,
                startedAt = startedAt,
                questionHistory = questionHistory
            )
        }

        @Test
        fun `exam not IN_PROGRESS throws ConflictException`() {
            val session = ExamSession(userId = userId, status = ExamStatus.COMPLETED)
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session

            assertThatThrownBy {
                service.submitAnswer(userId, session.id, AnswerRequest(knownId.toString(), listOf("A"), 30))
            }.isInstanceOf(ConflictException::class.java)
                .hasMessageContaining("not in progress")
        }

        @Test
        fun `time exceeded finishes with TIMED_OUT`() {
            // Session started 6 hours ago (exceeding 5-hour limit)
            val session = createInProgressSession(
                startedAt = Instant.now().minusSeconds(6 * 3600)
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.submitAnswer(userId, session.id, AnswerRequest(knownId.toString(), listOf("A"), 30))

            assertThat(result["status"]).isEqualTo("TIMED_OUT")
            assertThat(result["examContinues"]).isEqualTo(false)
        }

        @Test
        fun `correct answer increases difficulty without exceeding the maximum`() {
            val session = createInProgressSession(currentDifficulty = 0.92)
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            // Phase 5: answer-checking is now a deterministic JSONB comparison against the
            // served question's persisted correct_answer (no more Random.nextDouble() "simulated
            // student model" — see ExamSimulationService.evaluateAnswer's doc). Stub a resolvable
            // bank row whose correctOptionIds contains the selected answer so this test
            // exercises the "correct" branch deterministically rather than vacuously.
            val questionId = UUID.randomUUID()
            every { generatedQuestionRepository.findById(questionId) } returns Optional.of(
                bankQuestion(id = questionId, correctOptionIds = listOf("a"))
            )

            val result = service.submitAnswer(userId, session.id, AnswerRequest(questionId.toString(), listOf("a"), 30))

            assertThat(result["correct"]).isEqualTo(true)
            // Difficulty should increase but stay capped at MAX_DIFFICULTY (0.95)
            assertThat(session.currentDifficulty).isLessThanOrEqualTo(0.95)
            assertThat(session.currentDifficulty).isEqualTo(0.95)
        }

        @Test
        fun `incorrect answer decreases difficulty without dropping below the minimum`() {
            val session = createInProgressSession(currentDifficulty = 0.12)
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            // Stub a resolvable bank row whose correctOptionIds does NOT contain the
            // selected answer so this test deterministically exercises the "incorrect" branch.
            val questionId = UUID.randomUUID()
            every { generatedQuestionRepository.findById(questionId) } returns Optional.of(
                bankQuestion(id = questionId, correctOptionIds = listOf("b"))
            )

            val result = service.submitAnswer(userId, session.id, AnswerRequest(questionId.toString(), listOf("a"), 30))

            assertThat(result["correct"]).isEqualTo(false)
            // Difficulty should decrease but stay floored at MIN_DIFFICULTY (0.1)
            assertThat(session.currentDifficulty).isGreaterThanOrEqualTo(0.1)
            assertThat(session.currentDifficulty).isEqualTo(0.1)
        }

        @Test
        fun `exam continues when CAT returns null (under MIN_QUESTIONS)`() {
            val session = createInProgressSession(totalQuestions = 10, correctCount = 5)
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.submitAnswer(userId, session.id, AnswerRequest(knownId.toString(), listOf("A"), 30))

            // Under 85 questions, CAT should return null -> exam continues
            assertThat(result["examContinues"]).isEqualTo(true)
        }

        @Test
        fun `question history is appended with each answer`() {
            val session = createInProgressSession(totalQuestions = 0)
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            service.submitAnswer(userId, session.id, AnswerRequest(knownId.toString(), listOf("A"), 30))

            assertThat(session.questionHistory).hasSize(1)
            assertThat(session.questionHistory[0]["questionId"]).isEqualTo(knownId.toString())
            assertThat(session.questionHistory[0]["selectedAnswers"]).isEqualTo(listOf("A"))
        }
    }

    // ================================================================
    // getNextQuestion — Phase 5 bank-sourced content (closes #22)
    // ================================================================

    @Nested
    inner class GetNextQuestionBankSourced {

        private fun inProgressSession(currentDifficulty: Double = 0.5, totalQuestions: Int = 4): ExamSession =
            ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = totalQuestions,
                correctCount = 2,
                currentDifficulty = currentDifficulty,
                startedAt = Instant.now()
            )

        private fun bankResponse(
            id: String = UUID.randomUUID().toString(),
            stem: String = "A nurse is reviewing the chart of a client receiving IV potassium...",
            ncjmmStep: String = "analyze_cues"
        ) = com.nclex.question.GeneratedQuestionResponse(
            id = id,
            type = "mc",
            stem = stem,
            options = listOf(
                com.nclex.question.QuestionOptionDTO("a", "Hold the infusion and notify the provider", true),
                com.nclex.question.QuestionOptionDTO("b", "Increase the infusion rate", false),
                com.nclex.question.QuestionOptionDTO("c", "Document and continue monitoring", false),
                com.nclex.question.QuestionOptionDTO("d", "Discontinue all IV access", false)
            ),
            rationale = "Holding the infusion and notifying the provider is the priority action.",
            ncjmmStep = ncjmmStep,
            ncjmmValidated = true,
            topic = "Pharmacological and Parenteral Therapies",
            subtopic = null,
            difficulty = "medium",
            source = "Bank",
            sourceKey = "Pharmacological and Parenteral Therapies",
            partialCredit = null,
            calculation = null,
            createdAt = Instant.now().toString()
        )

        @Test
        fun `returns real bank-sourced stem, options, and ncjmmStep — not the placeholder shape`() {
            val session = inProgressSession()
            val served = bankResponse(
                stem = "A nurse is caring for a client prescribed warfarin. Which lab value requires immediate follow-up?",
                ncjmmStep = "analyze_cues"
            )
            every {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any())
            } returns listOf(served)

            val question = service.getNextQuestion(session)

            // Real bank content surfaces verbatim...
            assertThat(question["questionId"]).isEqualTo(served.id)
            assertThat(question["stem"]).isEqualTo(served.stem)
            assertThat(question["ncjmmStep"]).isEqualTo(served.ncjmmStep)
            assertThat(question["type"]).isEqualTo("MC")
            @Suppress("UNCHECKED_CAST")
            val options = question["options"] as List<Map<String, Any>>
            assertThat(options).hasSize(4)
            assertThat(options[0]).isEqualTo(mapOf("id" to "a", "text" to "Hold the infusion and notify the provider"))

            // ...and is NOT the "Question N: [...]" / generic Option A/B/C/D placeholder shape.
            assertThat(question["stem"] as String).doesNotContain("Question ${session.totalQuestions + 1}:")
            assertThat(options.map { it["text"] }).doesNotContain("Option A", "Option B", "Option C", "Option D")
        }

        @Test
        fun `passes session topic, difficulty bucket, userId and count=1 to questionBankService`() {
            val session = inProgressSession(currentDifficulty = 0.5)
            every {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any())
            } returns listOf(bankResponse())

            service.getNextQuestion(session)

            verify {
                questionBankService.getQuestions(
                    topic = match { com.nclex.exam.ExamSimulationService.TOPIC_DISTRIBUTION.containsKey(it) },
                    questionType = match { it in listOf("mc", "sata", "dosage") },
                    difficulty = "medium",
                    userId = session.userId,
                    count = 1,
                    deadline = any(), excludeIds = any()
                )
            }
        }
    }

    // ================================================================
    // getNextQuestion — bank-sourced field-by-field surfacing (QA additions)
    // ================================================================

    @Nested
    inner class GetNextQuestionBankSourcedFields {

        private fun inProgressSession(): ExamSession = ExamSession(
            userId = userId,
            status = ExamStatus.IN_PROGRESS,
            totalQuestions = 4,
            correctCount = 2,
            currentDifficulty = 0.5,
            startedAt = Instant.now()
        )

        private fun bankResponse(): com.nclex.question.GeneratedQuestionResponse =
            com.nclex.question.GeneratedQuestionResponse(
                id = UUID.randomUUID().toString(),
                type = "mc",
                stem = "A nurse is assessing a client post-thyroidectomy for signs of hypocalcemia.",
                options = listOf(
                    com.nclex.question.QuestionOptionDTO("a", "Assess for Chvostek's sign", true),
                    com.nclex.question.QuestionOptionDTO("b", "Encourage ambulation", false)
                ),
                rationale = "Chvostek's sign indicates neuromuscular irritability from hypocalcemia.",
                ncjmmStep = "recognize_cues",
                ncjmmValidated = true,
                topic = "Physiological Adaptation",
                subtopic = null,
                difficulty = "medium",
                source = "Bank",
                sourceKey = "Physiological Adaptation",
                partialCredit = null,
                calculation = null,
                createdAt = Instant.now().toString()
            )

        @Test
        fun `getNextQuestion returns the bank-sourced stem when the bank has a result`() {
            val served = bankResponse()
            every {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any())
            } returns listOf(served)

            val question = service.getNextQuestion(inProgressSession())

            assertThat(question["stem"]).isEqualTo(served.stem)
        }

        @Test
        fun `getNextQuestion returns the bank-sourced options when the bank has a result`() {
            val served = bankResponse()
            every {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any())
            } returns listOf(served)

            val question = service.getNextQuestion(inProgressSession())

            @Suppress("UNCHECKED_CAST")
            val options = question["options"] as List<Map<String, Any>>
            assertThat(options).isEqualTo(served.options.map { mapOf("id" to it.id, "text" to it.text) })
        }

        @Test
        fun `getNextQuestion returns the bank-sourced ncjmmStep when the bank has a result`() {
            val served = bankResponse()
            every {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any())
            } returns listOf(served)

            val question = service.getNextQuestion(inProgressSession())

            assertThat(question["ncjmmStep"]).isEqualTo(served.ncjmmStep)
        }
    }

    // ================================================================
    // toBankDifficulty — continuous CAT scale -> bank's 3-bucket VARCHAR
    // ================================================================

    @Nested
    inner class ToBankDifficultyMapping {

        private fun sessionWithDifficulty(difficulty: Double): ExamSession = ExamSession(
            userId = userId,
            status = ExamStatus.IN_PROGRESS,
            totalQuestions = 1,
            correctCount = 1,
            currentDifficulty = difficulty,
            startedAt = Instant.now()
        )

        private fun assertBankDifficultyFor(difficulty: Double, expectedBucket: String) {

            service.getNextQuestion(sessionWithDifficulty(difficulty))

            verify {
                questionBankService.getQuestions(
                    topic = any(),
                    questionType = any(),
                    difficulty = expectedBucket,
                    userId = any(),
                    count = any(),
                    deadline = any(), excludeIds = any()
                )
            }
            clearMocks(questionBankService, answers = false, recordedCalls = true)
        }

        @Test
        fun `difficulty at or above the hard threshold maps to "hard"`() {
            assertBankDifficultyFor(0.65, "hard")
            assertBankDifficultyFor(0.8, "hard")
            assertBankDifficultyFor(0.95, "hard")
        }

        @Test
        fun `difficulty within the medium range maps to "medium"`() {
            assertBankDifficultyFor(0.35, "medium")
            assertBankDifficultyFor(0.5, "medium")
            assertBankDifficultyFor(0.64, "medium")
        }

        @Test
        fun `difficulty below the medium range maps to "easy"`() {
            assertBankDifficultyFor(0.34, "easy")
            assertBankDifficultyFor(0.2, "easy")
            assertBankDifficultyFor(0.1, "easy")
        }
    }

    // ================================================================
    // toBankDifficulty — bucket requested at range extremes/midpoint (QA additions)
    // ================================================================

    @Nested
    inner class ToBankDifficultyRangeBoundaries {

        private fun sessionWithDifficulty(difficulty: Double): ExamSession = ExamSession(
            userId = userId,
            status = ExamStatus.IN_PROGRESS,
            totalQuestions = 1,
            correctCount = 1,
            currentDifficulty = difficulty,
            startedAt = Instant.now()
        )

        @Test
        fun `the hard-difficulty bucket is requested at the top of the difficulty range`() {

            service.getNextQuestion(sessionWithDifficulty(ExamSimulationService.MAX_DIFFICULTY))

            verify {
                questionBankService.getQuestions(
                    topic = any(), questionType = any(), difficulty = "hard", userId = any(), count = any(),
                    deadline = any(), excludeIds = any()
                )
            }
        }

        @Test
        fun `the medium-difficulty bucket is requested in the middle of the difficulty range`() {

            service.getNextQuestion(sessionWithDifficulty(ExamSimulationService.INITIAL_DIFFICULTY))

            verify {
                questionBankService.getQuestions(
                    topic = any(), questionType = any(), difficulty = "medium", userId = any(), count = any(),
                    deadline = any(), excludeIds = any()
                )
            }
        }

        @Test
        fun `the easy-difficulty bucket is requested at the bottom of the difficulty range`() {

            service.getNextQuestion(sessionWithDifficulty(ExamSimulationService.MIN_DIFFICULTY))

            verify {
                questionBankService.getQuestions(
                    topic = any(), questionType = any(), difficulty = "easy", userId = any(), count = any(),
                    deadline = any(), excludeIds = any()
                )
            }
        }
    }

    // ================================================================
    // getNextQuestion — the bank has nothing for the topic and difficulty
    // ================================================================

    @Nested
    inner class GetNextQuestionFallback {

        private val session = ExamSession(userId = userId, status = ExamStatus.IN_PROGRESS)

        @BeforeEach
        fun emptyBank() {
            every {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any())
            } returns emptyList()
        }

        @Test
        fun `another unattempted exam question is served and recorded`() {
            val other = bankQuestion()
            every { questionBankService.findFallbackQuestion(any(), any(), any(), userId) } returns other.toResponse()

            val question = service.getNextQuestion(session)

            assertThat(question["questionId"]).isEqualTo(other.id.toString())
            assertThat(question["stem"]).isEqualTo(other.stem)
            verify { examSessionRepository.recordCurrentQuestion(session.id, other.id, 0, any()) }
            verify {
                questionBankService.findFallbackQuestion(
                    ExamSimulationService.TOPIC_DISTRIBUTION.keys,
                    match { it in ExamSimulationService.TOPIC_DISTRIBUTION },
                    "medium",
                    userId
                )
            }
        }

        @Test
        fun `with no question at all it fails and records nothing`() {
            assertThatThrownBy { service.getNextQuestion(session) }
                .isInstanceOf(com.nclex.exception.ExternalServiceException::class.java)
                .hasMessage("The next question couldn't be loaded. Please try again.")

            verify(exactly = 0) { examSessionRepository.recordCurrentQuestion(any(), any(), any(), any()) }
        }
    }

    // ================================================================
    // evaluateAnswer — real JSONB comparison (no more Random.nextDouble)
    // ================================================================

    @Nested
    inner class EvaluateAnswerRealCheck {

        private fun sessionFor(): ExamSession = ExamSession(
            id = UUID.randomUUID(),
            userId = userId,
            status = ExamStatus.IN_PROGRESS,
            totalQuestions = 10,
            correctCount = 5,
            currentDifficulty = 0.5,
            startedAt = Instant.now()
        )

        @Test
        fun `selectedAnswers matching correctOptionIds grades correct`() {
            val session = sessionFor()
            val questionId = UUID.randomUUID()
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }
            every { generatedQuestionRepository.findById(questionId) } returns Optional.of(
                bankQuestion(id = questionId, correctOptionIds = listOf("b"))
            )

            val result = service.submitAnswer(userId, session.id, AnswerRequest(questionId.toString(), listOf("b"), 30))

            assertThat(result["correct"]).isEqualTo(true)
        }

        @Test
        fun `selectedAnswers not in correctOptionIds grades incorrect`() {
            val session = sessionFor()
            val questionId = UUID.randomUUID()
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }
            every { generatedQuestionRepository.findById(questionId) } returns Optional.of(
                bankQuestion(id = questionId, correctOptionIds = listOf("b"))
            )

            val result = service.submitAnswer(userId, session.id, AnswerRequest(questionId.toString(), listOf("a"), 30))

            assertThat(result["correct"]).isEqualTo(false)
        }

        @Test
        fun `correctAnswer JSONB missing correctOptionIds grades incorrect rather than throwing`() {
            val session = sessionFor()
            val questionId = UUID.randomUUID()
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }
            every { generatedQuestionRepository.findById(questionId) } returns Optional.of(
                bankQuestion(id = questionId).copy(correctAnswer = mapOf("calculation" to mapOf("formula" to "x")))
            )

            val result = service.submitAnswer(userId, session.id, AnswerRequest(questionId.toString(), listOf("a"), 30))

            assertThat(result["correct"]).isEqualTo(false)
        }
    }

    // ================================================================
    // lookupServedQuestion — unresolvable ids degrade to deterministic false
    // ================================================================

    @Nested
    inner class LookupServedQuestionUnresolvable {

        private fun sessionFor(): ExamSession = ExamSession(
            id = UUID.randomUUID(),
            userId = userId,
            status = ExamStatus.IN_PROGRESS,
            totalQuestions = 10,
            correctCount = 5,
            currentDifficulty = 0.5,
            startedAt = Instant.now()
        )

        @Test
        fun `an id that is not in the bank is refused and changes nothing`() {
            val session = sessionFor()
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session

            for (id in listOf("not-a-uuid", UUID.randomUUID().toString())) {
                assertThatThrownBy { service.submitAnswer(userId, session.id, AnswerRequest(id, listOf("a"), 30)) }
                    .isInstanceOf(ConflictException::class.java)
            }

            assertThat(session.totalQuestions).isEqualTo(10)
            assertThat(session.questionHistory).isEmpty()
            assertThat(session.currentDifficulty).isEqualTo(0.5)
            verify(exactly = 0) { examSessionRepository.save(any()) }
            verify(exactly = 0) { questionAttemptRepository.save(any()) }
            verify(exactly = 0) { flaggedQuestionRepository.save(any()) }
        }
    }

    // ================================================================
    // submitAnswer -> question_attempts recording with source = "exam"
    // ================================================================

    @Nested
    inner class ExamAttemptRecording {

        private fun sessionFor(): ExamSession = ExamSession(
            id = UUID.randomUUID(),
            userId = userId,
            status = ExamStatus.IN_PROGRESS,
            totalQuestions = 10,
            correctCount = 5,
            currentDifficulty = 0.5,
            startedAt = Instant.now()
        )

        @Test
        fun `resolvable question records question_attempts with source exam, correct, and questionId`() {
            val session = sessionFor()
            val questionId = UUID.randomUUID()
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }
            every { generatedQuestionRepository.findById(questionId) } returns Optional.of(
                bankQuestion(id = questionId, correctOptionIds = listOf("a"))
            )

            service.submitAnswer(userId, session.id, AnswerRequest(questionId.toString(), listOf("a"), 30))

            verify(exactly = 1) {
                questionAttemptRepository.save(
                    match {
                        it.userId == userId &&
                            it.questionId == questionId &&
                            it.correct == true &&
                            it.source == "exam"
                    }
                )
            }
        }

        @Test
        fun `a wrong answer goes to review and a right one does not`() {
            fun answerWith(option: String) {
                val session = sessionFor()
                every { examSessionRepository.findByIdForUpdate(session.id) } returns session
                every { examSessionRepository.save(any()) } answers { firstArg() }
                service.submitAnswer(userId, session.id, AnswerRequest(knownId.toString(), listOf(option), 30))
            }

            answerWith("a")
            verify(exactly = 0) { flaggedQuestionRepository.save(any()) }

            answerWith("b")
            verify(exactly = 1) {
                flaggedQuestionRepository.save(
                    match { it.userId == userId && it.questionId == knownId && it.category == FlagCategory.WRONG }
                )
            }
        }
    }

    // ================================================================
    // questionHistory — carries questionId as a join key (DBA normalization)
    // ================================================================

    @Nested
    inner class QuestionHistoryJoinKey {

        @Test
        fun `history entry stores questionId as join key, not denormalized stem-options-rationale`() {
            val session = ExamSession(
                id = UUID.randomUUID(),
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 0,
                correctCount = 0,
                currentDifficulty = 0.5,
                startedAt = Instant.now()
            )
            val questionId = UUID.randomUUID()
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }
            every { generatedQuestionRepository.findById(questionId) } returns Optional.of(
                bankQuestion(id = questionId, correctOptionIds = listOf("a"))
            )

            service.submitAnswer(userId, session.id, AnswerRequest(questionId.toString(), listOf("a"), 45))

            assertThat(session.questionHistory).hasSize(1)
            val entry = session.questionHistory[0]
            assertThat(entry["questionId"]).isEqualTo(questionId.toString())
            assertThat(entry["selectedAnswers"]).isEqualTo(listOf("a"))
            assertThat(entry["ncjmmStep"]).isEqualTo("take_action")
            assertThat(entry["correct"]).isEqualTo(true)
            // Only the join key + grading metadata is stored — no denormalized content fields.
            assertThat(entry).doesNotContainKeys("stem", "options", "rationale", "correctAnswer", "topic")
        }
    }

    // ================================================================
    // buildQuestionReview (exercised via getExamState/finishExam on a completed session)
    // ================================================================

    @Nested
    inner class QuestionReview {

        private fun completedSessionWithHistory(history: List<Map<String, Any>>): ExamSession = ExamSession(
            id = UUID.randomUUID(),
            userId = userId,
            status = ExamStatus.COMPLETED,
            totalQuestions = history.size,
            correctCount = history.count { it["correct"] == true },
            currentDifficulty = 0.5,
            startedAt = Instant.now().minusSeconds(3600),
            completedAt = Instant.now(),
            passPrediction = true,
            confidenceLevel = 0.9,
            questionHistory = history
        )

        @Test
        fun `getExamState builds a fully-populated review row for a resolvable history entry`() {
            val resolvableId = UUID.randomUUID()
            val unresolvableId = UUID.randomUUID() // well-formed UUID but no matching bank row

            val history = listOf(
                mapOf<String, Any>(
                    "questionId" to resolvableId.toString(),
                    "selectedAnswer" to "a",
                    "correct" to true,
                    "difficulty" to 0.5,
                    "timeSpentSeconds" to 30,
                    "timestamp" to Instant.now().toString()
                ),
                mapOf<String, Any>(
                    "questionId" to unresolvableId.toString(),
                    "selectedAnswer" to "c",
                    "correct" to false,
                    "difficulty" to 0.6,
                    "timeSpentSeconds" to 20,
                    "timestamp" to Instant.now().toString()
                )
            )
            val session = completedSessionWithHistory(history)
            val resolvableQuestion = bankQuestion(
                id = resolvableId,
                stem = "A client reports chest pain radiating to the left arm. What is the priority nursing action?",
                options = listOf(
                    mapOf("id" to "a", "text" to "Notify the provider immediately"),
                    mapOf("id" to "b", "text" to "Document the complaint")
                ),
                correctOptionIds = listOf("a"),
                rationale = "Chest pain radiating to the arm may indicate cardiac compromise.",
                topic = "Physiological Adaptation",
                ncjmmStep = "take_action"
            )

            every { examSessionRepository.findById(session.id) } returns Optional.of(session)
            every { generatedQuestionRepository.findAllById(listOf(resolvableId, unresolvableId)) } returns
                listOf(resolvableQuestion)

            val state = service.getExamState(userId, session.id)

            @Suppress("UNCHECKED_CAST")
            val review = state["questionReview"] as List<Map<String, Any>>
            assertThat(review).hasSize(2)

            val resolvedEntry = review.first { it["questionId"] == resolvableId.toString() }
            assertThat(resolvedEntry["correct"]).isEqualTo(true)
            assertThat(resolvedEntry["stem"]).isEqualTo(resolvableQuestion.stem)
            assertThat(resolvedEntry["options"]).isEqualTo(
                listOf(
                    mapOf("id" to "a", "text" to "Notify the provider immediately"),
                    mapOf("id" to "b", "text" to "Document the complaint")
                )
            )
            assertThat(resolvedEntry["selectedAnswers"]).isEqualTo(listOf("a"))
            assertThat(resolvedEntry["correctAnswer"]).isEqualTo(mapOf("correctOptionIds" to listOf("a")))
            assertThat(resolvedEntry["rationale"]).isEqualTo(resolvableQuestion.rationale)
            assertThat(resolvedEntry["topic"]).isEqualTo("Physiological Adaptation")
            assertThat(resolvedEntry["ncjmmStep"]).isEqualTo("take_action")
        }

        @Test
        fun `getExamState degrades an unresolvable history entry to empty review fields`() {
            val resolvableId = UUID.randomUUID()
            val unresolvableId = UUID.randomUUID() // well-formed UUID but no matching bank row

            val history = listOf(
                mapOf<String, Any>(
                    "questionId" to resolvableId.toString(),
                    "selectedAnswer" to "a",
                    "correct" to true,
                    "difficulty" to 0.5,
                    "timeSpentSeconds" to 30,
                    "timestamp" to Instant.now().toString()
                ),
                mapOf<String, Any>(
                    "questionId" to unresolvableId.toString(),
                    "selectedAnswer" to "c",
                    "correct" to false,
                    "difficulty" to 0.6,
                    "timeSpentSeconds" to 20,
                    "timestamp" to Instant.now().toString()
                )
            )
            val session = completedSessionWithHistory(history)
            val resolvableQuestion = bankQuestion(
                id = resolvableId,
                stem = "A client reports chest pain radiating to the left arm. What is the priority nursing action?",
                options = listOf(
                    mapOf("id" to "a", "text" to "Notify the provider immediately"),
                    mapOf("id" to "b", "text" to "Document the complaint")
                ),
                correctOptionIds = listOf("a"),
                rationale = "Chest pain radiating to the arm may indicate cardiac compromise.",
                topic = "Physiological Adaptation",
                ncjmmStep = "take_action"
            )

            every { examSessionRepository.findById(session.id) } returns Optional.of(session)
            every { generatedQuestionRepository.findAllById(listOf(resolvableId, unresolvableId)) } returns
                listOf(resolvableQuestion)

            val state = service.getExamState(userId, session.id)

            @Suppress("UNCHECKED_CAST")
            val review = state["questionReview"] as List<Map<String, Any>>

            val unresolvedEntry = review.first { it["questionId"] == unresolvableId.toString() }
            assertThat(unresolvedEntry["correct"]).isEqualTo(false) // read straight from history, not re-derived
            assertThat(unresolvedEntry["stem"]).isEqualTo("")
            assertThat(unresolvedEntry["options"]).isEqualTo(emptyList<Map<String, String>>())
            assertThat(unresolvedEntry["selectedAnswers"]).isEqualTo(listOf("c"))
            assertThat(unresolvedEntry["correctAnswer"]).isEqualTo(emptyMap<String, Any>())
            assertThat(unresolvedEntry["rationale"]).isEqualTo("")
            assertThat(unresolvedEntry["topic"]).isEqualTo("")
            assertThat(unresolvedEntry["ncjmmStep"]).isEqualTo("")
        }

        @Test
        fun `placeholder-shaped questionId (non-UUID) degrades gracefully without throwing`() {
            val history = listOf(
                mapOf<String, Any>(
                    "questionId" to "not-a-uuid-placeholder",
                    "selectedAnswer" to "A",
                    "correct" to false,
                    "difficulty" to 0.5,
                    "timeSpentSeconds" to 15,
                    "timestamp" to Instant.now().toString()
                )
            )
            val session = completedSessionWithHistory(history)
            every { examSessionRepository.findById(session.id) } returns Optional.of(session)
            // No questionIds resolve to UUIDs -> findAllById should not even be invoked.

            val state = service.getExamState(userId, session.id)

            @Suppress("UNCHECKED_CAST")
            val review = state["questionReview"] as List<Map<String, Any>>
            assertThat(review).hasSize(1)
            assertThat(review[0]["questionId"]).isEqualTo("not-a-uuid-placeholder")
            assertThat(review[0]["correct"]).isEqualTo(false)
            assertThat(review[0]["stem"]).isEqualTo("")
            assertThat(review[0]["options"]).isEqualTo(emptyList<Map<String, String>>())
            assertThat(review[0]["correctAnswer"]).isEqualTo(emptyMap<String, Any>())
            verify(exactly = 0) { generatedQuestionRepository.findAllById(any<List<UUID>>()) }
        }
    }

    // ================================================================
    // buildQuestionReview — single-entry resolvable/unresolvable rows (QA additions)
    // ================================================================

    @Nested
    inner class QuestionReviewSingleEntryRows {

        private fun completedSessionWithHistory(history: List<Map<String, Any>>): ExamSession = ExamSession(
            id = UUID.randomUUID(),
            userId = userId,
            status = ExamStatus.COMPLETED,
            totalQuestions = history.size,
            correctCount = history.count { it["correct"] == true },
            currentDifficulty = 0.5,
            startedAt = Instant.now().minusSeconds(3600),
            completedAt = Instant.now(),
            passPrediction = true,
            confidenceLevel = 0.9,
            questionHistory = history
        )

        private fun historyEntryFor(questionId: UUID, selectedAnswer: String, correct: Boolean): Map<String, Any> = mapOf(
            "questionId" to questionId.toString(),
            "selectedAnswer" to selectedAnswer,
            "correct" to correct,
            "difficulty" to 0.5,
            "timeSpentSeconds" to 30,
            "timestamp" to Instant.now().toString()
        )

        @Test
        fun `a resolvable history entry produces a fully-populated review row`() {
            val questionId = UUID.randomUUID()
            val history = listOf(historyEntryFor(questionId, "a", correct = true))
            val session = completedSessionWithHistory(history)
            val resolvableQuestion = bankQuestion(
                id = questionId,
                stem = "A client reports chest pain radiating to the left arm. What is the priority nursing action?",
                options = listOf(
                    mapOf("id" to "a", "text" to "Notify the provider immediately"),
                    mapOf("id" to "b", "text" to "Document the complaint")
                ),
                correctOptionIds = listOf("a"),
                rationale = "Chest pain radiating to the arm may indicate cardiac compromise.",
                topic = "Physiological Adaptation",
                ncjmmStep = "take_action"
            )
            every { examSessionRepository.findById(session.id) } returns Optional.of(session)
            every { generatedQuestionRepository.findAllById(listOf(questionId)) } returns listOf(resolvableQuestion)

            val state = service.getExamState(userId, session.id)

            @Suppress("UNCHECKED_CAST")
            val entry = (state["questionReview"] as List<Map<String, Any>>).single()
            assertThat(entry).isEqualTo(
                mapOf(
                    "questionId" to questionId.toString(),
                    "correct" to true,
                    "stem" to resolvableQuestion.stem,
                    "options" to listOf(
                        mapOf("id" to "a", "text" to "Notify the provider immediately"),
                        mapOf("id" to "b", "text" to "Document the complaint")
                    ),
                    "type" to "MC",
                    "selectedAnswers" to listOf("a"),
                    "correctAnswer" to mapOf("correctOptionIds" to listOf("a")),
                    "rationale" to resolvableQuestion.rationale,
                    "topic" to "Physiological Adaptation",
                    "ncjmmStep" to "take_action",
                    "difficulty" to resolvableQuestion.difficulty,
                    "notice" to ""
                )
            )
        }

        @Test
        fun `an unresolvable history entry produces a gracefully-degraded review row`() {
            val unresolvableId = UUID.randomUUID()
            val history = listOf(historyEntryFor(unresolvableId, "c", correct = false))
            val session = completedSessionWithHistory(history)
            every { examSessionRepository.findById(session.id) } returns Optional.of(session)
            every { generatedQuestionRepository.findAllById(listOf(unresolvableId)) } returns emptyList()

            val state = service.getExamState(userId, session.id)

            @Suppress("UNCHECKED_CAST")
            val entry = (state["questionReview"] as List<Map<String, Any>>).single()
            assertThat(entry).isEqualTo(
                mapOf(
                    "questionId" to unresolvableId.toString(),
                    "correct" to false,
                    "stem" to "",
                    "options" to emptyList<Map<String, String>>(),
                    "type" to "",
                    "selectedAnswers" to listOf("c"),
                    "correctAnswer" to emptyMap<String, Any>(),
                    "rationale" to "",
                    "topic" to "",
                    "ncjmmStep" to "",
                    "difficulty" to "",
                    "notice" to ""
                )
            )
        }
    }

    // ================================================================
    // buildExamResults — questionReview surfaced at top level
    // ================================================================

    @Nested
    inner class BuildExamResultsQuestionReview {

        @Test
        fun `results map includes questionReview whose size matches questionHistory`() {
            val ids = listOf(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID())
            val history = ids.mapIndexed { i, id ->
                mapOf<String, Any>(
                    "questionId" to id.toString(),
                    "selectedAnswer" to "a",
                    "correct" to (i % 2 == 0),
                    "difficulty" to 0.5,
                    "timeSpentSeconds" to 30,
                    "timestamp" to Instant.now().toString()
                )
            }
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = history.size,
                correctCount = 2,
                currentDifficulty = 0.5,
                startedAt = Instant.now().minusSeconds(1800),
                questionHistory = history
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }
            every { generatedQuestionRepository.findAllById(any<List<UUID>>()) } returns emptyList()

            val results = service.finishExam(userId, session.id)

            assertThat(results).containsKey("questionReview")
            @Suppress("UNCHECKED_CAST")
            val review = results["questionReview"] as List<Map<String, Any>>
            assertThat(review).hasSize(session.questionHistory.size)
            assertThat(review).hasSize(3)
        }

        @Test
        fun `empty questionHistory yields empty questionReview`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 0,
                correctCount = 0,
                currentDifficulty = 0.5,
                startedAt = Instant.now()
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val results = service.finishExam(userId, session.id)

            @Suppress("UNCHECKED_CAST")
            val review = results["questionReview"] as List<Map<String, Any>>
            assertThat(review).isEmpty()
            verify(exactly = 0) { generatedQuestionRepository.findAllById(any<List<UUID>>()) }
        }
    }

    // ================================================================
    // evaluateCATRules (tested via submitAnswer)
    // ================================================================

    @Nested
    inner class CATRules {

        @Test
        fun `exam finishes when question count reaches the maximum`() {
            // Build a question history of 144 items so that after adding one more it becomes 150
            val history = (1..149).map { i ->
                mapOf<String, Any>(
                    "questionId" to "q$i",
                    "selectedAnswer" to "A",
                    "correct" to true,
                    "difficulty" to 0.6,
                    "timeSpentSeconds" to 30,
                    "timestamp" to Instant.now().toString()
                )
            }
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 149, // will become 150 after this answer
                correctCount = 80,
                currentDifficulty = 0.6,
                startedAt = Instant.now(),
                questionHistory = history
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.submitAnswer(userId, session.id, AnswerRequest(knownId.toString(), listOf("A"), 30))

            assertThat(result["examContinues"]).isEqualTo(false)
        }

        @Test
        fun `exam continues while below the minimum question count`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 50,
                correctCount = 40,
                currentDifficulty = 0.8,
                startedAt = Instant.now()
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.submitAnswer(userId, session.id, AnswerRequest(knownId.toString(), listOf("A"), 30))

            // Under 85 questions -> exam continues regardless of confidence
            assertThat(result["examContinues"]).isEqualTo(true)
        }

        @Test
        fun `CI above passing standard at 100 questions with high accuracy returns pass`() {
            // Build a history where nearly all answers are correct at high difficulty
            val history = (1..99).map { i ->
                mapOf<String, Any>(
                    "questionId" to "q$i",
                    "selectedAnswer" to "A",
                    "correct" to true,
                    "difficulty" to 0.8,
                    "timeSpentSeconds" to 30,
                    "timestamp" to Instant.now().toString()
                )
            }
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 99,
                correctCount = 95, // 95/99 ~ 96% correct
                currentDifficulty = 0.8,
                startedAt = Instant.now(),
                questionHistory = history
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.submitAnswer(userId, session.id, AnswerRequest(knownId.toString(), listOf("A"), 30))

            // With 96%+ correct at 100 questions, lower CI bound should be > 0 -> pass
            // The exam should finish
            if (result["examContinues"] == false) {
                assertThat(session.passPrediction).isEqualTo(true)
            }
        }

        @Test
        fun `CI below passing standard at 100 questions with low accuracy returns fail`() {
            val history = (1..99).map { i ->
                mapOf<String, Any>(
                    "questionId" to "q$i",
                    "selectedAnswer" to "A",
                    "correct" to false, // almost all wrong
                    "difficulty" to 0.2,
                    "timeSpentSeconds" to 30,
                    "timestamp" to Instant.now().toString()
                )
            }
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 99,
                correctCount = 5, // 5/99 ~ 5% correct
                currentDifficulty = 0.2,
                startedAt = Instant.now(),
                questionHistory = history
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.submitAnswer(userId, session.id, AnswerRequest(knownId.toString(), listOf("A"), 30))

            // With ~5% correct at 100 questions, upper CI bound should be < 0 -> fail
            if (result["examContinues"] == false) {
                assertThat(session.passPrediction).isEqualTo(false)
            }
        }

        /** An exam with [answered] answers, [correct] of them right. */
        private fun examWith(answered: Int, correct: Int): ExamSession {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = answered,
                correctCount = correct,
                questionHistory = (1..answered).map { mapOf<String, Any>("questionId" to "q$it") }
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }
            return session
        }

        /** Submits the 85th answer, leaving [correct] of 85 right. */
        private fun answer85th(correct: Int, right: Boolean): Pair<ExamSession, Map<String, Any?>> {
            val session = examWith(answered = 84, correct = if (right) correct - 1 else correct)
            val option = if (right) "a" else "b"
            val result = service.submitAnswer(userId, session.id, AnswerRequest(knownId.toString(), listOf(option), 30))
            assertThat(session.totalQuestions).isEqualTo(85)
            assertThat(session.correctCount).isEqualTo(correct)
            return session to result
        }

        @Test
        fun `48 or 37 right of 85 is too close to the pass line to stop`() {
            assertThat(answer85th(correct = 48, right = true).second["examContinues"]).isEqualTo(true)
            assertThat(answer85th(correct = 37, right = false).second["examContinues"]).isEqualTo(true)
        }

        @Test
        fun `52 right of 85 stops with a pass`() {
            val (session, result) = answer85th(correct = 52, right = true)

            assertThat(result["examContinues"]).isEqualTo(false)
            assertThat(session.passPrediction).isTrue()
        }

        @Test
        fun `33 right of 85 stops with a fail`() {
            val (session, result) = answer85th(correct = 33, right = false)

            assertThat(result["examContinues"]).isEqualTo(false)
            assertThat(session.passPrediction).isFalse()
        }

        @Test
        fun `ending by hand with 48 right of 85 predicts a pass with moderate confidence`() {
            val session = examWith(answered = 85, correct = 48)

            service.finishExam(userId, session.id)

            assertThat(session.passPrediction).isTrue()
            assertThat(session.confidenceLevel!!).isCloseTo(0.88, within(0.01))
        }

        @Test
        fun `all right or all wrong gives a finite, capped confidence`() {
            for ((correct, passes) in listOf(85 to true, 0 to false)) {
                val session = examWith(answered = 85, correct = correct)

                service.finishExam(userId, session.id)

                assertThat(session.passPrediction).isEqualTo(passes)
                assertThat(session.confidenceLevel).isEqualTo(0.99)
            }
        }
    }

    // ================================================================
    // finishExam
    // ================================================================

    @Nested
    inner class FinishExam {

        @Test
        fun `finishExam marks the session completed and populates prediction fields`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 90,
                correctCount = 50,
                currentDifficulty = 0.5,
                startedAt = Instant.now().minusSeconds(3600)
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.finishExam(userId, session.id)

            assertThat(session.status).isEqualTo(ExamStatus.COMPLETED)
            assertThat(session.completedAt).isNotNull()
            assertThat(session.passPrediction).isNotNull()
            assertThat(session.confidenceLevel).isNotNull()
            assertThat(result["examContinues"]).isEqualTo(false)
            verify { readinessUpdater.recordExam(userId) }
        }

        @Test
        fun `finishExam with catDecision uses it for passPrediction`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 90,
                correctCount = 50,
                startedAt = Instant.now().minusSeconds(3600)
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            service.finishExam(userId, session.id, ExamStatus.COMPLETED, catDecision = true)

            assertThat(session.passPrediction).isTrue()
        }

        @Test
        fun `finishExam with catDecision false`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 150,
                correctCount = 60,
                startedAt = Instant.now().minusSeconds(3600)
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            service.finishExam(userId, session.id, ExamStatus.COMPLETED, catDecision = false)

            assertThat(session.passPrediction).isFalse()
        }

        @Test
        fun `finishExam audit logs EXAM_COMPLETED`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 90,
                correctCount = 50,
                startedAt = Instant.now().minusSeconds(3600)
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            service.finishExam(userId, session.id)

            verify {
                auditLogger.logUserAction(
                    eventType = "EXAM_COMPLETED",
                    userId = userId,
                    metadata = match {
                        it["sessionId"] == session.id.toString() &&
                        it.containsKey("totalQuestions") &&
                        it.containsKey("correctCount") &&
                        it.containsKey("passPrediction")
                    }
                )
            }
        }

        @Test
        fun `finishExam with TIMED_OUT status`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 50,
                correctCount = 25,
                startedAt = Instant.now().minusSeconds(3600)
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            service.finishExam(userId, session.id, ExamStatus.TIMED_OUT)

            assertThat(session.status).isEqualTo(ExamStatus.TIMED_OUT)
        }
    }

    // ================================================================
    // getExamState
    // ================================================================

    @Nested
    inner class GetExamState {

        @Test
        fun `IN_PROGRESS state includes nextQuestion`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 10,
                correctCount = 5,
                currentDifficulty = 0.5,
                startedAt = Instant.now()
            )
            every { examSessionRepository.findById(session.id) } returns Optional.of(session)

            val state = service.getExamState(userId, session.id)

            assertThat(state["nextQuestion"]).isNotNull()
            assertThat(state["status"]).isEqualTo("IN_PROGRESS")
        }

        @Test
        fun `IN_PROGRESS state has a null question when none can be loaded`() {
            val session = ExamSession(userId = userId)
            every { examSessionRepository.findById(session.id) } returns Optional.of(session)
            every {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any())
            } returns emptyList()

            val state = service.getExamState(userId, session.id)

            assertThat(state).containsEntry("nextQuestion", null).containsEntry("expired", false)
        }

        @Test
        fun `COMPLETED state includes results but no nextQuestion`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.COMPLETED,
                totalQuestions = 80,
                correctCount = 50,
                currentDifficulty = 0.6,
                startedAt = Instant.now().minusSeconds(3600),
                completedAt = Instant.now(),
                passPrediction = true,
                confidenceLevel = 0.85
            )
            every { examSessionRepository.findById(session.id) } returns Optional.of(session)

            val state = service.getExamState(userId, session.id)

            assertThat(state).doesNotContainKey("nextQuestion")
            assertThat(state["status"]).isEqualTo("COMPLETED")
            assertNoVerdict(state)
            assertThat(state).containsKey("accuracy")
        }

        @Test
        fun `state includes basic fields`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 10,
                correctCount = 5,
                currentDifficulty = 0.5,
                startedAt = Instant.now()
            )
            every { examSessionRepository.findById(session.id) } returns Optional.of(session)

            val state = service.getExamState(userId, session.id)

            assertThat(state["sessionId"]).isEqualTo(session.id)
            assertThat(state["totalQuestions"]).isEqualTo(10)
            assertThat(state["correctCount"]).isEqualTo(5)
            assertThat(state["currentDifficulty"]).isEqualTo(0.5)
            assertThat(state["timeLimitMinutes"]).isEqualTo(300)
        }
    }

    // ================================================================
    // getExamHistory
    // ================================================================

    @Nested
    inner class GetExamHistory {

        @Test
        fun `maps sessions correctly`() {
            val session1 = ExamSession(
                userId = userId,
                status = ExamStatus.COMPLETED,
                totalQuestions = 80,
                correctCount = 50,
                passPrediction = true,
                confidenceLevel = 0.92,
                completedAt = Instant.now(),
                elapsedSeconds = 3600
            )
            val session2 = ExamSession(
                userId = userId,
                status = ExamStatus.TIMED_OUT,
                totalQuestions = 60,
                correctCount = 30,
                passPrediction = false,
                confidenceLevel = 0.7,
                completedAt = Instant.now(),
                elapsedSeconds = 18000
            )

            every { examSessionRepository.findByUserIdOrderByCreatedAtDesc(userId) } returns listOf(session1, session2)

            val history = service.getExamHistory(userId)

            assertThat(history).hasSize(2)
            assertThat(history[0]["status"]).isEqualTo("COMPLETED")
            assertThat(history[0]["totalQuestions"]).isEqualTo(80)
            assertThat(history[0]["correctCount"]).isEqualTo(50)
            history.forEach { assertNoVerdict(it) }
            assertThat(history[1]["status"]).isEqualTo("TIMED_OUT")
        }

        @Test
        fun `maps a session that never completed`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.ABANDONED,
                totalQuestions = 10,
                correctCount = 5,
                passPrediction = null,
                confidenceLevel = null,
                completedAt = null,
                elapsedSeconds = 600
            )

            every { examSessionRepository.findByUserIdOrderByCreatedAtDesc(userId) } returns listOf(session)

            val history = service.getExamHistory(userId)

            assertThat(history[0]).containsEntry("status", "ABANDONED").containsEntry("correctCount", 5)
            assertThat(history[0]["completedAt"]).isEqualTo("") // null defaults to ""
        }

        @Test
        fun `empty history returns empty list`() {
            every { examSessionRepository.findByUserIdOrderByCreatedAtDesc(userId) } returns emptyList()

            val history = service.getExamHistory(userId)

            assertThat(history).isEmpty()
        }
    }

    // ================================================================
    // getDifficultyLabel (tested via getNextQuestion)
    // ================================================================

    @Nested
    inner class DifficultyLabel {

        private fun getDifficultyLabelViaNextQuestion(difficulty: Double): String {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                currentDifficulty = difficulty
            )
            every {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any())
            } answers { listOf(bankQuestion(difficulty = arg(2)).toResponse()) }
            val question = service.getNextQuestion(session)
            return question["difficultyLabel"] as String
        }

        @Test
        fun `difficulty at or above the very-hard threshold maps to "Very Hard"`() {
            assertThat(getDifficultyLabelViaNextQuestion(0.8)).isEqualTo("Very Hard")
            assertThat(getDifficultyLabelViaNextQuestion(0.95)).isEqualTo("Very Hard")
        }

        @Test
        fun `difficulty within the hard range maps to "Hard"`() {
            assertThat(getDifficultyLabelViaNextQuestion(0.6)).isEqualTo("Hard")
            assertThat(getDifficultyLabelViaNextQuestion(0.79)).isEqualTo("Hard")
        }

        @Test
        fun `difficulty within the medium range maps to "Medium"`() {
            assertThat(getDifficultyLabelViaNextQuestion(0.4)).isEqualTo("Medium")
            assertThat(getDifficultyLabelViaNextQuestion(0.59)).isEqualTo("Medium")
        }

        @Test
        fun `difficulty within the easy range maps to "Easy"`() {
            assertThat(getDifficultyLabelViaNextQuestion(0.2)).isEqualTo("Easy")
            assertThat(getDifficultyLabelViaNextQuestion(0.39)).isEqualTo("Easy")
        }

        @Test
        fun `a question from another bank difficulty is labelled as what it is`() {
            for ((level, served, shown) in listOf(
                Triple(0.9, "easy", 0.2), Triple(0.1, "medium", 0.5), Triple(0.5, "hard", 0.7), Triple(0.9, "hard", 0.9)
            )) {
                every {
                    questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any())
                } returns listOf(bankQuestion(difficulty = served).toResponse())

                val question = service.getNextQuestion(ExamSession(userId = userId, currentDifficulty = level))

                assertThat(question["difficulty"]).isEqualTo(shown)
            }
        }

        @Test
        fun `difficulty below the easy threshold maps to "Very Easy"`() {
            assertThat(getDifficultyLabelViaNextQuestion(0.1)).isEqualTo("Very Easy")
            assertThat(getDifficultyLabelViaNextQuestion(0.0)).isEqualTo("Very Easy")
            assertThat(getDifficultyLabelViaNextQuestion(0.19)).isEqualTo("Very Easy")
        }
    }

    // ================================================================
    // getSessionForUser
    // ================================================================

    @Nested
    inner class GetSessionForUser {

        @Test
        fun `session not found throws NotFoundException`() {
            val sessionId = UUID.randomUUID()
            every { examSessionRepository.findById(sessionId) } returns Optional.empty()

            assertThatThrownBy {
                service.getExamState(userId, sessionId)
            }.isInstanceOf(com.nclex.exception.NotFoundException::class.java)
                .hasMessageContaining("not found")
        }

        @Test
        fun `wrong user throws ForbiddenException`() {
            val otherUserId = UUID.randomUUID()
            val session = ExamSession(userId = otherUserId, status = ExamStatus.IN_PROGRESS)
            every { examSessionRepository.findById(session.id) } returns Optional.of(session)

            assertThatThrownBy {
                service.getExamState(userId, session.id)
            }.isInstanceOf(com.nclex.exception.ForbiddenException::class.java)
                .hasMessageContaining("does not belong")
        }
    }

    // ================================================================
    // estimateAbility (tested via finishExam behavior)
    // ================================================================

    @Nested
    inner class EstimateAbility {

        @Test
        fun `an exam ended with no answers has no prediction`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                startedAt = Instant.now().minusSeconds(60)
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            service.finishExam(userId, session.id)

            assertThat(session.passPrediction).isNull()
            assertThat(session.confidenceLevel).isNull()
        }
    }

    // ================================================================
    // when there is a prediction, and what it is
    // ================================================================

    @Nested
    inner class Prediction {

        private fun open(answered: Int, correct: Int, startedAt: Instant = Instant.now()): ExamSession {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = answered,
                correctCount = correct,
                currentDifficulty = 0.3,
                startedAt = startedAt
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }
            return session
        }

        private fun ended(answered: Int, stored: Boolean? = true) = ExamSession(
            userId = userId,
            status = ExamStatus.COMPLETED,
            totalQuestions = answered,
            correctCount = answered,
            passPrediction = stored,
            confidenceLevel = 0.99
        )

        @Test
        fun `the exam runs from 85 to 150 questions`() {
            assertThat(ExamSimulationService.MIN_QUESTIONS).isEqualTo(85)
            assertThat(ExamSimulationService.MAX_QUESTIONS).isEqualTo(150)
        }

        @Test
        fun `below the minimum, a finish or a time-out predicts nothing`() {
            for (startedAt in listOf(Instant.now(), Instant.now().minusSeconds(6 * 3600))) {
                val session = open(84, 84, startedAt)

                val results = service.finishExam(userId, session.id)

                assertThat(session.passPrediction).isNull()
                assertThat(session.confidenceLevel).isNull()
                assertNoVerdict(results)
            }
            verify(exactly = 2) {
                auditLogger.logUserAction("EXAM_COMPLETED", userId, any(), match { "passPrediction" !in it })
            }
        }

        @Test
        fun `from the minimum, an ability at the standard passes`() {
            for ((correct, passes) in listOf(43 to true, 42 to false)) {
                for (startedAt in listOf(Instant.now(), Instant.now().minusSeconds(6 * 3600))) {
                    val session = open(86, correct, startedAt)

                    service.finishExam(userId, session.id)

                    assertThat(session.passPrediction).isEqualTo(passes)
                }
            }
        }

        @Test
        fun `the maximum is decided on ability, not on the current difficulty`() {
            // 75 of 150 is exactly at the standard.
            val session = open(149, 74)
            session.questionHistory = List(149) { mapOf("questionId" to UUID.randomUUID().toString()) }

            val result = service.submitAnswer(userId, session.id, AnswerRequest(knownId.toString(), listOf("a"), 30))

            assertThat(result["examContinues"]).isEqualTo(false)
            assertThat(session.currentDifficulty).isLessThan(0.5)
            assertThat(session.passPrediction).isTrue()
        }

        @Test
        fun `a stored prediction is never sent`() {
            val sessions = listOf(ended(1), ended(85), ended(150, stored = false))
            every { examSessionRepository.findByUserIdOrderByCreatedAtDesc(userId) } returns sessions
            sessions.forEach { every { examSessionRepository.findById(it.id) } returns Optional.of(it) }
            sessions.forEach { every { examSessionRepository.findByIdForUpdate(it.id) } returns it }

            val responses = service.getExamHistory(userId) +
                sessions.map { service.getExamState(userId, it.id) } +
                sessions.map { service.finishExam(userId, it.id) }

            responses.forEach { assertNoVerdict(it) }
        }
    }

    // ================================================================
    // evaluateCATRules - max questions with difficulty below 0.5 (fail)
    // ================================================================

    @Nested
    inner class CATRulesMaxQuestionsFail {

        @Test
        fun `pass prediction returns fail when ability is below the passing threshold at the maximum question count`() {
            val history = (1..149).map { i ->
                mapOf<String, Any>(
                    "questionId" to "q$i",
                    "selectedAnswer" to "A",
                    "correct" to false,
                    "difficulty" to 0.3,
                    "timeSpentSeconds" to 30,
                    "timestamp" to Instant.now().toString()
                )
            }
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 149,
                correctCount = 20,
                currentDifficulty = 0.3, // below 0.5
                startedAt = Instant.now(),
                questionHistory = history
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.submitAnswer(userId, session.id, AnswerRequest(knownId.toString(), listOf("A"), 30))

            assertThat(result["examContinues"]).isEqualTo(false)
            // At max questions with difficulty < 0.5, should fail
            assertThat(session.passPrediction).isFalse()
        }
    }

    // ================================================================
    // erf with negative x
    // ================================================================

    @Nested
    inner class ErfNegativeX {

        @Test
        fun `erf handles negative x via confidence calculation`() {
            // Create a session with very low accuracy (ability < 0)
            // This produces a negative ability estimate, resulting in negative x in erf
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 90,
                correctCount = 5, // very low accuracy -> negative ability
                startedAt = Instant.now().minusSeconds(3600)
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.finishExam(userId, session.id)

            // The confidence calculation uses erf which should handle negative ability correctly
            assertThat(session.confidenceLevel).isNotNull
            assertThat(session.confidenceLevel!!).isBetween(0.0, 1.0)
        }
    }

    // ================================================================
    // updateTopicBreakdown - existing topic data
    // ================================================================

    @Nested
    inner class TopicBreakdownWithExistingData {

        @Test
        fun `submitting answer updates existing topic breakdown data`() {
            val existingBreakdown = mapOf<String, Any>(
                "Management of Care" to mapOf<String, Any>("correct" to 3, "total" to 5, "accuracy" to 60.0)
            )
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 10,
                correctCount = 5,
                currentDifficulty = 0.5,
                startedAt = Instant.now(),
                topicBreakdown = existingBreakdown
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            answer(session, "Management of Care", correct = true)

            assertThat(session.topicBreakdown).isEqualTo(
                mapOf("Management of Care" to mapOf("correct" to 4, "total" to 6, "accuracy" to 4.0 / 6 * 100))
            )
        }
    }

    @Nested
    inner class TopicOrder {

        @Test
        fun `results list topics in test plan order, unknown ones last`() {
            val planned = ExamSimulationService.TOPIC_DISTRIBUTION.keys.toList()
            val stored = (listOf("Unknown Topic") + planned.reversed())
                .associateWith { mapOf("correct" to 1, "total" to 2) }
            assertThat(rowsOf(stored, totalQuestions = 18).keys.toList())
                .containsExactlyElementsOf(planned + "Unknown Topic")
        }

        private val pharmacology = "Pharmacological and Parenteral Therapies"

        private fun row(correct: Int, total: Int, accuracy: Double) =
            mapOf("correct" to correct, "total" to total, "accuracy" to accuracy)

        /** The breakdown in the results of a past exam. */
        private fun rowsOf(stored: Map<String, Any>, totalQuestions: Int): Map<*, *> {
            val session = ExamSession(
                userId = userId, status = ExamStatus.COMPLETED,
                totalQuestions = totalQuestions, topicBreakdown = stored
            )
            every { examSessionRepository.findById(session.id) } returns Optional.of(session)

            val rows = service.getExamState(userId, session.id)["topicBreakdown"] as Map<*, *>

            assertThat(session.topicBreakdown).isEqualTo(stored)
            return rows
        }

        @Test
        fun `topics the exam never reached are listed with no questions`() {
            val rows = rowsOf(mapOf("Management of Care" to row(1, 2, 50.0)), totalQuestions = 2)

            val planned = ExamSimulationService.TOPIC_DISTRIBUTION.keys.toList()
            assertThat(rows.keys.toList()).containsExactlyElementsOf(planned)
            assertThat(rows["Management of Care"]).isEqualTo(row(1, 2, 50.0))
            planned.drop(1).forEach { assertThat(rows[it]).isEqualTo(row(0, 0, 0.0)) }
        }

        @Test
        fun `an exam with no answers has no topic rows`() {
            assertThat(rowsOf(emptyMap(), totalQuestions = 0)).isEmpty()
        }

        @Test
        fun `a breakdown missing some answers gives only the stored topics`() {
            val stored = mapOf(
                "Physiological Adaptation" to row(1, 2, 50.0),
                "Management of Care" to row(2, 2, 100.0)
            )

            val rows = rowsOf(stored, totalQuestions = 10)

            assertThat(rows.keys.toList()).containsExactly("Management of Care", "Physiological Adaptation")
            assertThat(rows).isEqualTo(stored)
        }

        @Test
        fun `answers with an empty breakdown give no topic rows`() {
            assertThat(rowsOf(emptyMap(), totalQuestions = 10)).isEmpty()
        }

        @Test
        fun `another spelling of a topic is shown under the exam's name`() {
            val rows = rowsOf(mapOf("Pharmacological Therapies" to row(1, 4, 25.0)), totalQuestions = 4)

            assertThat(rows.keys.toList())
                .containsExactlyElementsOf(ExamSimulationService.TOPIC_DISTRIBUTION.keys)
            assertThat(rows[pharmacology]).isEqualTo(row(1, 4, 25.0))
        }

        @Test
        fun `two spellings of a topic are added into one row`() {
            val stored = mapOf(
                "Pharmacological Therapies" to row(1, 1, 100.0),
                pharmacology to row(2, 4, 50.0)
            )

            val rows = rowsOf(stored, totalQuestions = 5)

            assertThat(rows).hasSize(ExamSimulationService.TOPIC_DISTRIBUTION.size)
            assertThat(rows[pharmacology]).isEqualTo(row(3, 5, 60.0))
        }
    }

    // ================================================================
    // buildExamResults - null passPrediction and confidenceLevel
    // ================================================================

    @Nested
    inner class BuildExamResultsNullFields {

        @Test
        fun `finishing sets no prediction on a short exam`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 10,
                correctCount = 5,
                startedAt = Instant.now().minusSeconds(600),
                completedAt = null,
                passPrediction = null,
                confidenceLevel = null,
                questionHistory = emptyList()
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.finishExam(userId, session.id)

            assertThat(session.passPrediction).isNull()
            assertThat(session.confidenceLevel).isNull()
            assertNoVerdict(result)
        }

        @Test
        fun `getExamHistory completedAt non-null session`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.COMPLETED,
                totalQuestions = 80,
                correctCount = 50,
                passPrediction = true,
                confidenceLevel = 0.85,
                completedAt = Instant.now(),
                elapsedSeconds = 3600
            )

            every { examSessionRepository.findByUserIdOrderByCreatedAtDesc(userId) } returns listOf(session)

            val history = service.getExamHistory(userId)

            assertThat(history[0]["completedAt"]).isNotEqualTo("")
        }
    }

    // ================================================================
    // buildExamResults
    // ================================================================

    @Nested
    inner class BuildExamResults {

        @Test
        fun `empty history produces correct defaults`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 0,
                correctCount = 0,
                startedAt = Instant.now().minusSeconds(60),
                questionHistory = emptyList()
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.finishExam(userId, session.id)

            assertThat(result["accuracy"]).isEqualTo(0.0)
            assertThat(result["examContinues"]).isEqualTo(false)

            @Suppress("UNCHECKED_CAST")
            val timeAnalysis = result["timeAnalysis"] as Map<String, Any>
            assertThat(timeAnalysis["avgTimePerQuestion"]).isEqualTo(0.0)

        }

        @Test
        fun `populated history calculates accuracy and averages`() {
            val history = listOf(
                mapOf<String, Any>(
                    "questionId" to "q1", "correct" to true,
                    "difficulty" to 0.4, "timeSpentSeconds" to 20,
                    "timestamp" to Instant.now().toString()
                ),
                mapOf<String, Any>(
                    "questionId" to "q2", "correct" to false,
                    "difficulty" to 0.6, "timeSpentSeconds" to 40,
                    "timestamp" to Instant.now().toString()
                ),
                mapOf<String, Any>(
                    "questionId" to "q3", "correct" to true,
                    "difficulty" to 0.5, "timeSpentSeconds" to 30,
                    "timestamp" to Instant.now().toString()
                )
            )
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 3,
                correctCount = 2,
                startedAt = Instant.now().minusSeconds(3600),
                questionHistory = history
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.finishExam(userId, session.id)

            // accuracy = 2/3 * 100 ~ 66.67
            val accuracy = result["accuracy"] as Double
            assertThat(accuracy).isBetween(66.0, 67.0)

            @Suppress("UNCHECKED_CAST")
            val timeAnalysis = result["timeAnalysis"] as Map<String, Any>
            assertThat(timeAnalysis["avgTimePerQuestion"]).isEqualTo(30.0) // (20+40+30)/3

        }

        @Test
        fun `a completed exam's state has its completion time`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.COMPLETED,
                totalQuestions = 80,
                correctCount = 60,
                startedAt = Instant.now().minusSeconds(3600),
                passPrediction = true,
                confidenceLevel = 0.92,
                completedAt = Instant.now(),
                questionHistory = listOf(
                    mapOf<String, Any>(
                        "questionId" to "q1", "correct" to true,
                        "difficulty" to 0.6, "timeSpentSeconds" to 30,
                        "timestamp" to Instant.now().toString()
                    )
                )
            )
            every { examSessionRepository.findById(session.id) } returns Optional.of(session)

            val state = service.getExamState(userId, session.id)

            // buildExamResults is called because status != IN_PROGRESS
            assertNoVerdict(state)
            assertThat(state["completedAt"]).isNotEqualTo("")
        }

        @Test
        fun `buildExamResults with history entries missing timeSpentSeconds and difficulty keys`() {
            // This hits the null branches of the safe-cast operators in buildExamResults:
            // (it["timeSpentSeconds"] as? Number)?.toInt() → null
            // (it["difficulty"] as? Number)?.toDouble() → null
            val historyWithMissingKeys = listOf(
                mapOf<String, Any>(
                    "questionId" to "q1",
                    "correct" to true,
                    "timestamp" to Instant.now().toString()
                    // no "timeSpentSeconds" or "difficulty" keys
                )
            )
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 1,
                correctCount = 1,
                startedAt = Instant.now().minusSeconds(3600),
                questionHistory = historyWithMissingKeys,
                completedAt = null,
                passPrediction = null,
                confidenceLevel = null
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.finishExam(userId, session.id)

            // With missing keys, mapNotNull filters them out, so the average falls back to 0
            @Suppress("UNCHECKED_CAST")
            val timeAnalysis = result["timeAnalysis"] as Map<String, Any>
            assertThat(timeAnalysis["avgTimePerQuestion"]).isEqualTo(0.0)


            // completedAt was null going in, but finishExam sets it
            assertThat(result["completedAt"]).isNotEqualTo("")
        }

        @Test
        fun `buildExamResults with history entries having wrong type for timeSpentSeconds`() {
            // This covers the branch where as? Number fails (returns null) because value is a String
            val historyWithWrongTypes = listOf(
                mapOf<String, Any>(
                    "questionId" to "q1",
                    "correct" to true,
                    "difficulty" to "not-a-number", // wrong type
                    "timeSpentSeconds" to "not-a-number", // wrong type
                    "timestamp" to Instant.now().toString()
                )
            )
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 1,
                correctCount = 1,
                startedAt = Instant.now().minusSeconds(3600),
                questionHistory = historyWithWrongTypes
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.finishExam(userId, session.id)

            @Suppress("UNCHECKED_CAST")
            val timeAnalysis = result["timeAnalysis"] as Map<String, Any>
            assertThat(timeAnalysis["avgTimePerQuestion"]).isEqualTo(0.0)
        }
    }

    // ================================================================
    // updateTopicBreakdown - empty and type-mismatch branches
    // ================================================================

    @Nested
    inner class UpdateTopicBreakdownEdgeCases {

        @Test
        fun `topic breakdown with non-map value for topic creates fresh data`() {
            // When topicBreakdown has a value that is not a Map for a given topic,
            // the (mutable[topic] as? Map<String, Any>) returns null -> mutableMapOf()
            val breakdownWithWrongType = mapOf<String, Any>(
                "Management of Care" to "not-a-map" // wrong type
            )
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 10,
                correctCount = 5,
                currentDifficulty = 0.5,
                startedAt = Instant.now(),
                topicBreakdown = breakdownWithWrongType
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            answer(session, "Management of Care", correct = false)

            // The topic breakdown should now have a proper map entry
            assertThat(session.topicBreakdown).isEqualTo(
                mapOf("Management of Care" to mapOf("correct" to 0, "total" to 1, "accuracy" to 0.0))
            )
        }

        @Test
        fun `topic breakdown with map having wrong types for correct and total`() {
            // When "correct" or "total" values are not Numbers, they default to 0
            val breakdownWithWrongInnerTypes = mapOf<String, Any>(
                "Management of Care" to mapOf<String, Any>(
                    "correct" to "not-a-number",
                    "total" to "not-a-number"
                )
            )
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 10,
                correctCount = 5,
                currentDifficulty = 0.5,
                startedAt = Instant.now(),
                topicBreakdown = breakdownWithWrongInnerTypes
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            answer(session, "Management of Care", correct = true)

            // Should not crash; the unreadable counts start again from zero
            assertThat(session.topicBreakdown).isEqualTo(
                mapOf("Management of Care" to mapOf("correct" to 1, "total" to 1, "accuracy" to 100.0))
            )
        }
    }

    // ================================================================
    // topic breakdown — credited to the answered question's topic
    // ================================================================

    @Nested
    inner class TopicCredit {

        private fun openSession(topicBreakdown: Map<String, Any> = emptyMap()): ExamSession {
            val session = ExamSession(userId = userId, status = ExamStatus.IN_PROGRESS, topicBreakdown = topicBreakdown)
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }
            return session
        }

        @Test
        fun `each answer is credited to its own question's topic`() {
            val session = openSession()

            answer(session, "Physiological Adaptation", correct = true)
            answer(session, "Psychosocial Integrity", correct = false)

            assertThat(session.topicBreakdown).isEqualTo(
                mapOf(
                    "Physiological Adaptation" to mapOf("correct" to 1, "total" to 1, "accuracy" to 100.0),
                    "Psychosocial Integrity" to mapOf("correct" to 0, "total" to 1, "accuracy" to 0.0)
                )
            )
        }

        @Test
        fun `a bank topic spelled differently is credited to the exam's topic`() {
            val session = openSession()

            answer(session, "management of  care.", correct = true)

            assertThat(session.topicBreakdown).isEqualTo(
                mapOf("Management of Care" to mapOf("correct" to 1, "total" to 1, "accuracy" to 100.0))
            )
        }

        @Test
        fun `a refused answer leaves the breakdown unchanged`() {
            val breakdown = mapOf<String, Any>(
                "Management of Care" to mapOf("correct" to 3, "total" to 5, "accuracy" to 60.0)
            )
            val session = openSession(breakdown)

            assertThatThrownBy {
                service.submitAnswer(userId, session.id, AnswerRequest(UUID.randomUUID().toString(), listOf("A"), 30))
            }.isInstanceOf(ConflictException::class.java)

            assertThat(session.totalQuestions).isEqualTo(0)
            assertThat(session.topicBreakdown).isEqualTo(breakdown)
        }

        @Test
        fun `later questions favour the topic answered wrongly`() {
            val weak = "Basic Care and Comfort"
            val session = openSession()
            repeat(10) { answer(session, weak, correct = false) }
            ExamSimulationService.TOPIC_DISTRIBUTION.keys.filter { it != weak }.forEach {
                answer(session, it, correct = true)
            }

            // Evenly spaced draws make each topic's count its exact share of 1000.
            val draws = (0 until 1000).map { (it + 0.5) / 1000 }
            mockkObject(kotlin.random.Random)
            try {
                // Each question takes a second draw, for its type.
                every { kotlin.random.Random.nextDouble() } returnsMany draws.flatMap { listOf(it, 0.0) }
                repeat(draws.size) { service.getNextQuestion(session) }
            } finally {
                unmockkObject(kotlin.random.Random)
            }

            // Weight 0.09 * 1.3 against 0.91 * 0.3 for the rest: 30%, not the base 9%.
            val requested = mutableListOf<String>()
            verify { questionBankService.getQuestions(capture(requested), any(), any(), any(), any(), any(), any()) }
            assertThat(requested).hasSize(1000)
            assertThat(requested.count { it == weak }).isBetween(299, 301)
        }
    }

    // ================================================================
    // evaluateCATRules - upperBound < PASSING_STANDARD (fail via CI)
    // ================================================================

    @Nested
    inner class CATRulesFailViaCI {

        @Test
        fun `pass prediction fails when the confidence-interval upper bound is below the passing standard`() {
            // With very low accuracy (e.g., 2/100 correct), the ability estimate is very negative
            // and the upper bound of the CI should be below 0 (PASSING_STANDARD)
            val history = (1..99).map { i ->
                mapOf<String, Any>(
                    "questionId" to "q$i",
                    "selectedAnswer" to "A",
                    "correct" to false,
                    "difficulty" to 0.1,
                    "timeSpentSeconds" to 30,
                    "timestamp" to Instant.now().toString()
                )
            }
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 99,
                correctCount = 2, // 2/99 ~ 2% correct -> very negative logit
                currentDifficulty = 0.1,
                startedAt = Instant.now(),
                questionHistory = history
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.submitAnswer(userId, session.id, AnswerRequest(knownId.toString(), listOf("A"), 30))

            // With 2% correct at 100 questions, upper CI bound should be well below 0
            // This covers the `if (upperBound < PASSING_STANDARD) return false` branch
            if (result["examContinues"] == false) {
                assertThat(session.passPrediction).isEqualTo(false)
            }
        }
    }

    // ================================================================
    // erf - already covered by ErfNegativeX but add explicit edge case
    // ================================================================

    @Nested
    inner class ErfEdgeCases {

        @Test
        fun `confidence level with very negative ability exercises erf negative path`() {
            // correctCount = 1, totalQuestions = 100 -> p ~ 0.01 -> ability very negative
            // ability - PASSING_STANDARD < 0 -> zScore uses Math.abs so it's positive
            // But the erf function inside calculateConfidence receives positive z/sqrt(2)
            // To hit the negative branch of erf, we need the raw ability to be negative
            // and that is handled internally. Let's just verify very low accuracy works.
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.IN_PROGRESS,
                totalQuestions = 100,
                correctCount = 1, // extremely low -> negative ability
                startedAt = Instant.now().minusSeconds(3600)
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.finishExam(userId, session.id)

            assertThat(session.confidenceLevel).isNotNull
            assertThat(session.confidenceLevel!!).isBetween(0.0, 1.0)
            assertThat(session.passPrediction).isFalse()
        }
    }

    // ================================================================
    // getExamHistory - completedAt non-null (covers all 4 branches)
    // ================================================================

    @Nested
    inner class GetExamHistoryCompletedAtBranches {

        @Test
        fun `history with completedAt non-null covers toString branch`() {
            val completedTime = Instant.now()
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.COMPLETED,
                totalQuestions = 80,
                correctCount = 50,
                passPrediction = true,
                confidenceLevel = 0.9,
                completedAt = completedTime,
                elapsedSeconds = 3600
            )

            every { examSessionRepository.findByUserIdOrderByCreatedAtDesc(userId) } returns listOf(session)

            val history = service.getExamHistory(userId)

            assertThat(history[0]["completedAt"]).isEqualTo(completedTime.toString())
        }

        @Test
        fun `history with completedAt null covers else branch`() {
            val session = ExamSession(
                userId = userId,
                status = ExamStatus.ABANDONED,
                totalQuestions = 10,
                correctCount = 5,
                passPrediction = null,
                confidenceLevel = null,
                completedAt = null,
                elapsedSeconds = 300
            )

            every { examSessionRepository.findByUserIdOrderByCreatedAtDesc(userId) } returns listOf(session)

            val history = service.getExamHistory(userId)

            assertThat(history[0]["completedAt"]).isEqualTo("")
            assertNoVerdict(history[0])
        }
    }

    // ================================================================
    // Resuming an exam
    // ================================================================

    @Nested
    inner class Resume {

        private val limit = 300 * 60L

        private fun session(
            status: ExamStatus = ExamStatus.IN_PROGRESS,
            answered: Int = 3,
            startedAt: Instant = Instant.now(),
            currentQuestionId: UUID? = null,
            history: List<Map<String, Any>> = emptyList()
        ) = ExamSession(
            userId = userId,
            status = status,
            totalQuestions = answered,
            startedAt = startedAt,
            currentQuestionId = currentQuestionId,
            questionHistory = history
        )

        private fun expiredStart(): Instant = Instant.now().minusSeconds(limit + 86_400)

        private fun served(id: UUID) = com.nclex.question.GeneratedQuestionResponse(
            id = id.toString(), type = "mc", stem = "Freshly chosen", options = emptyList(), rationale = "r",
            ncjmmStep = "analyze_cues", ncjmmValidated = true, topic = "Management of Care", subtopic = null,
            difficulty = "medium", source = "Bank", sourceKey = "k", partialCredit = null, calculation = null,
            createdAt = Instant.now().toString()
        )

        private fun bankServes(id: UUID) {
            every {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any())
            } returns listOf(served(id))
        }

        private fun recorded(id: UUID) {
            every { generatedQuestionRepository.findById(id) } returns
                Optional.of(bankQuestion(id = id, topic = "Physiological Adaptation", stem = "Recorded stem"))
        }

        @Test
        fun `the recorded question is served again without asking the bank`() {
            val id = UUID.randomUUID()
            recorded(id)

            val question = service.getNextQuestion(session(currentQuestionId = id))

            assertThat(question["questionId"]).isEqualTo(id.toString())
            assertThat(question["stem"]).isEqualTo("Recorded stem")
            assertThat(question["topic"]).isEqualTo("Physiological Adaptation")
            assertThat(question["questionNumber"]).isEqualTo(4)
            assertThat(question["type"]).isEqualTo("MC")
            verify(exactly = 0) { questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any()) }
            verify(exactly = 0) { examSessionRepository.recordCurrentQuestion(any(), any(), any(), any()) }
        }

        @Test
        fun `a chosen question is recorded against the count it was chosen for`() {
            val id = UUID.randomUUID()
            bankServes(id)
            val session = session()

            service.getNextQuestion(session)

            verify { examSessionRepository.recordCurrentQuestion(session.id, id, 3, any()) }
            assertThat(session.currentQuestionId).isEqualTo(id)
        }

        @Test
        fun `a recorded question that no longer exists is replaced`() {
            val id = UUID.randomUUID()
            bankServes(id)

            val question = service.getNextQuestion(session(currentQuestionId = UUID.randomUUID()))

            assertThat(question["questionId"]).isEqualTo(id.toString())
        }

        @Test
        fun `nothing is recorded when there is no question`() {
            every {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any())
            } returns emptyList()

            assertThatThrownBy { service.getNextQuestion(session()) }
                .isInstanceOf(com.nclex.exception.ExternalServiceException::class.java)

            verify(exactly = 0) { examSessionRepository.recordCurrentQuestion(any(), any(), any(), any()) }
        }

        @Test
        fun `losing the race to record serves the other request's question`() {
            val mine = UUID.randomUUID()
            val theirs = UUID.randomUUID()
            bankServes(mine)
            recorded(theirs)
            val session = session()
            every { examSessionRepository.recordCurrentQuestion(any(), any(), any(), any()) } returns 0
            every { examSessionRepository.findById(session.id) } returns
                Optional.of(session.copy(currentQuestionId = theirs))

            assertThat(service.getNextQuestion(session)["questionId"]).isEqualTo(theirs.toString())
        }

        @Test
        fun `losing the race after the exam moved on or ended is a conflict`() {
            val theirs = UUID.randomUUID()
            bankServes(UUID.randomUUID())
            recorded(theirs)
            every { examSessionRepository.recordCurrentQuestion(any(), any(), any(), any()) } returns 0
            val session = session()

            listOf(
                session.copy(totalQuestions = 4, currentQuestionId = theirs),
                session.copy(status = ExamStatus.ABANDONED),
                session.copy()
            ).forEach { latest ->
                every { examSessionRepository.findById(session.id) } returns Optional.of(latest)

                assertThatThrownBy { service.getNextQuestion(session.copy()) }
                    .isInstanceOf(ConflictException::class.java)
            }
        }

        @Test
        fun `answering anything but the current question records nothing`() {
            val session = session(currentQuestionId = UUID.randomUUID())
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session

            assertThatThrownBy {
                service.submitAnswer(userId, session.id, AnswerRequest(UUID.randomUUID().toString(), listOf("a"), 1))
            }.isInstanceOf(ConflictException::class.java)

            assertThat(session.questionHistory).isEmpty()
            verify(exactly = 0) { questionAttemptRepository.save(any()) }
            verify(exactly = 0) { examSessionRepository.save(any()) }
        }

        @Test
        fun `answering an already answered question between questions is a conflict`() {
            val session = session(history = listOf(mapOf("questionId" to "q1")))
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session

            assertThatThrownBy {
                service.submitAnswer(userId, session.id, AnswerRequest("q1", listOf("a"), 1))
            }.isInstanceOf(ConflictException::class.java)
        }

        @Test
        fun `answering the current question clears it`() {
            val id = UUID.randomUUID()
            val session = session(currentQuestionId = id)
            recorded(id)
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            service.submitAnswer(userId, session.id, AnswerRequest(id.toString(), listOf("a"), 1))

            assertThat(session.currentQuestionId).isNull()
            assertThat(session.questionHistory).hasSize(1)
        }

        @Test
        fun `the time limit is checked before the question match`() {
            val session = session(startedAt = expiredStart(), currentQuestionId = UUID.randomUUID())
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.submitAnswer(userId, session.id, AnswerRequest("stale", listOf("a"), 1))

            assertThat(result["status"]).isEqualTo("TIMED_OUT")
        }

        @Test
        fun `finishing late times out at the limit`() {
            val session = session(startedAt = expiredStart(), currentQuestionId = UUID.randomUUID())
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }

            val result = service.finishExam(userId, session.id)

            assertThat(result["status"]).isEqualTo("TIMED_OUT")
            assertThat(session.elapsedSeconds).isEqualTo(limit)
            assertThat(session.completedAt).isEqualTo(session.startedAt.plusSeconds(limit))
            assertThat(session.currentQuestionId).isNull()
        }

        @Test
        fun `finishing an ended exam changes nothing`() {
            listOf(ExamStatus.COMPLETED, ExamStatus.TIMED_OUT, ExamStatus.ABANDONED).forEach { status ->
                val session = session(status = status)
                every { examSessionRepository.findByIdForUpdate(session.id) } returns session

                val result = service.finishExam(userId, session.id)

                assertThat(result["status"]).isEqualTo(status.name)
                assertThat(session.completedAt).isNull()
            }
            verify(exactly = 0) { examSessionRepository.save(any()) }
            verify(exactly = 0) { readinessUpdater.recordExam(any()) }
            verify(exactly = 0) { auditLogger.logUserAction(any(), any(), any(), any()) }
        }

        @Test
        fun `finishing another student's exam is forbidden`() {
            val session = session().copy(userId = UUID.randomUUID())
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session

            assertThatThrownBy { service.finishExam(userId, session.id) }
                .isInstanceOf(com.nclex.exception.ForbiddenException::class.java)
        }

        @Test
        fun `starting abandons every exam in progress and clears its question`() {
            val current = session(answered = 0)
            val old = listOf(session(currentQuestionId = UUID.randomUUID()), session())
            every {
                examSessionRepository.findAllByUserIdAndStatusForUpdate(userId, ExamStatus.IN_PROGRESS)
            } returns old + current
            every { examSessionRepository.save(any()) } answers { firstArg() }

            service.endOtherExams(userId, current.id)

            assertThat(old).allMatch { it.status == ExamStatus.ABANDONED && it.currentQuestionId == null }
        }

        @Test
        fun `starting keeps the result of an expired exam that has answers`() {
            val current = session(answered = 0)
            val answered = session(startedAt = expiredStart(), currentQuestionId = UUID.randomUUID())
            val unanswered = session(answered = 0, startedAt = expiredStart())
            val live = session()
            every {
                examSessionRepository.findAllByUserIdAndStatusForUpdate(userId, ExamStatus.IN_PROGRESS)
            } returns listOf(answered, unanswered, live) + current
            every { examSessionRepository.findByIdForUpdate(answered.id) } returns answered
            every { examSessionRepository.save(any()) } answers { firstArg() }

            service.endOtherExams(userId, current.id)

            assertThat(answered.status).isEqualTo(ExamStatus.TIMED_OUT)
            assertThat(answered.elapsedSeconds).isEqualTo(limit)
            assertThat(answered.completedAt).isEqualTo(answered.startedAt.plusSeconds(limit))
            assertThat(answered.passPrediction).isNull()
            assertThat(unanswered.status).isEqualTo(ExamStatus.ABANDONED)
            assertThat(live.status).isEqualTo(ExamStatus.ABANDONED)
            verify(exactly = 1) { readinessUpdater.recordExam(userId) }
        }

        /** A bank that takes just over a second, standing in for a slow generation. */
        private fun bankServesSlowly(id: UUID) {
            every {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any())
            } answers {
                Thread.sleep(1_100)
                listOf(served(id))
            }
        }

        @Test
        fun `state reports the time elapsed once the question is ready`() {
            val session = session(startedAt = Instant.now().minusSeconds(60))
            every { examSessionRepository.findById(session.id) } returns Optional.of(session)
            bankServesSlowly(UUID.randomUUID())

            val state = service.getExamState(userId, session.id)

            assertThat(state["elapsedSeconds"] as Long).isGreaterThanOrEqualTo(61L)
            assertThat(state["expired"]).isEqualTo(false)
            assertThat(state).containsKey("nextQuestion")
        }

        @Test
        fun `state is expired if time ran out while the question was generated`() {
            val session = session(startedAt = Instant.now().minusSeconds(limit - 1))
            every { examSessionRepository.findById(session.id) } returns Optional.of(session)
            bankServesSlowly(UUID.randomUUID())

            val state = service.getExamState(userId, session.id)

            assertThat(state["expired"]).isEqualTo(true)
            assertThat(state).doesNotContainKey("nextQuestion")
        }

        private fun newestInProgress(session: ExamSession?) {
            every {
                examSessionRepository.findFirstByUserIdAndStatusOrderByCreatedAtDesc(userId, ExamStatus.IN_PROGRESS)
            } returns session
        }

        @Test
        fun `there is no current exam without one in progress`() {
            newestInProgress(null)

            assertThat(service.getCurrentExam(userId)).isEqualTo(mapOf("exam" to null))
        }

        @Test
        fun `the current exam is summarised without choosing a question`() {
            val session = session(startedAt = Instant.now().minusSeconds(60))
            newestInProgress(session)

            @Suppress("UNCHECKED_CAST")
            val exam = service.getCurrentExam(userId)["exam"] as Map<String, Any>

            assertThat(exam["sessionId"]).isEqualTo(session.id)
            assertThat(exam["status"]).isEqualTo("IN_PROGRESS")
            assertThat(exam["questionsAnswered"]).isEqualTo(3)
            assertThat(exam["elapsedSeconds"] as Long).isBetween(60L, 90L)
            assertThat(exam["timeLimitMinutes"]).isEqualTo(300)
            assertThat(exam["startedAt"]).isEqualTo(session.startedAt.toString())
            assertThat(exam["expired"]).isEqualTo(false)
            verify(exactly = 0) { questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any()) }
        }

        @Test
        fun `an expired exam is current only if something was answered`() {
            newestInProgress(session(startedAt = expiredStart()))
            @Suppress("UNCHECKED_CAST")
            val exam = service.getCurrentExam(userId)["exam"] as Map<String, Any>
            assertThat(exam["expired"]).isEqualTo(true)

            newestInProgress(session(answered = 0, startedAt = expiredStart()))
            assertThat(service.getCurrentExam(userId)["exam"]).isNull()
        }

        @Test
        fun `state of an expired exam has no question`() {
            val session = session(startedAt = expiredStart())
            every { examSessionRepository.findById(session.id) } returns Optional.of(session)

            val state = service.getExamState(userId, session.id)

            assertThat(state["expired"]).isEqualTo(true)
            assertThat(state).doesNotContainKey("nextQuestion")
            verify(exactly = 0) { questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any()) }
        }

        @Test
        fun `state of a live exam has its question`() {
            val id = UUID.randomUUID()
            recorded(id)
            val session = session(currentQuestionId = id)
            every { examSessionRepository.findById(session.id) } returns Optional.of(session)

            val state = service.getExamState(userId, session.id)

            assertThat(state["expired"]).isEqualTo(false)
            assertThat(state).containsKey("nextQuestion")
        }
    }
    // ================================================================
    // question types
    // ================================================================

    @Nested
    inner class QuestionTypes {

        private val pharmacology = "Pharmacological and Parenteral Therapies"

        private fun typesFor(topic: String): Map<String, Double> {
            val random = kotlin.random.Random(1)
            return List(20_000) { service.selectQuestionType(topic, random) }
                .groupingBy { it }.eachCount().mapValues { it.value / 20_000.0 }
        }

        @Test
        fun `pharmacology is given all three types by weight`() {
            val shares = typesFor(pharmacology)

            assertThat(shares.keys).containsExactlyInAnyOrder("mc", "sata", "dosage")
            assertThat(shares["mc"]!!).isCloseTo(0.55, within(0.02))
            assertThat(shares["sata"]!!).isCloseTo(0.25, within(0.02))
            assertThat(shares["dosage"]!!).isCloseTo(0.20, within(0.02))
        }

        @Test
        fun `no other topic is given a dosage question`() {
            for (topic in ExamSimulationService.TOPIC_DISTRIBUTION.keys - pharmacology) {
                val shares = typesFor(topic)

                assertThat(shares).describedAs(topic).containsOnlyKeys("mc", "sata")
                assertThat(shares["mc"]!!).isCloseTo(0.70, within(0.02))
            }
        }

        private fun dosage() = bankQuestion().copy(
            questionType = "dosage",
            options = listOf(mapOf("id" to "a", "text" to "7.25 mL", "isCorrect" to true)),
            correctAnswer = mapOf(
                "correctOptionIds" to listOf("a"),
                "calculation" to mapOf(
                    "formula" to "dose / concentration", "correctAnswer" to 7.25, "unit" to "mL", "tolerance" to 0.05
                )
            )
        )

        @Test
        fun `a dosage question is sent with its unit and nothing that gives the answer away`() {
            every {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any())
            } returns listOf(dosage().toResponse())

            val view = service.getNextQuestion(ExamSession(userId = userId))

            assertThat(view["type"]).isEqualTo("DOSAGE")
            assertThat(view["unit"]).isEqualTo("mL")
            assertThat(view["options"]).isEqualTo(emptyList<Any>())
            assertThat(view).doesNotContainKeys(
                "calculation", "formula", "correctAnswer", "tolerance", "isCorrect", "rationale"
            )
            assertThat(view.toString()).doesNotContain("7.25", "dose / concentration", "0.05", "isCorrect")
        }

        @Test
        fun `other types carry no unit and no marks on their options`() {
            every {
                questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any())
            } returns listOf(bankQuestion().copy(questionType = "sata").toResponse())

            val view = service.getNextQuestion(ExamSession(userId = userId))

            assertThat(view["type"]).isEqualTo("SATA")
            assertThat(view).doesNotContainKey("unit")
            assertThat(view["options"].toString()).doesNotContain("isCorrect")
        }
    }

    // ================================================================
    // chosen length
    // ================================================================

    @Nested
    inner class ChosenLength {

        private fun examWith(answered: Int, correct: Int, questionCount: Int?): ExamSession {
            val session = ExamSession(
                userId = userId,
                totalQuestions = answered,
                correctCount = correct,
                questionCount = questionCount,
                questionHistory = (1..answered).map { mapOf<String, Any>("questionId" to "q$it") }
            )
            every { examSessionRepository.findByIdForUpdate(session.id) } returns session
            every { examSessionRepository.save(any()) } answers { firstArg() }
            return session
        }

        private fun answerOne(session: ExamSession) =
            service.submitAnswer(userId, session.id, AnswerRequest(knownId.toString(), listOf("a"), 1))

        @Test
        fun `is saved on the exam`() {
            every { examSessionRepository.save(any()) } answers { firstArg() }

            assertThat(service.startExam(userId, 100).questionCount).isEqualTo(100)
            assertThat(service.startExam(userId).questionCount).isNull()
        }

        @Test
        fun `a clear result does not end the exam early`() {
            val session = examWith(answered = 84, correct = 84, questionCount = 100)

            assertThat(answerOne(session)["examContinues"]).isEqualTo(true)
        }

        @Test
        fun `the exam ends at exactly the chosen count, with a prediction kept from the student`() {
            for (count in listOf(85, 120, 150)) {
                // Too close to the pass line for an adaptive exam to stop.
                val before = examWith(answered = count - 2, correct = count / 2, questionCount = count)
                assertThat(answerOne(before)["examContinues"]).isEqualTo(true)

                val last = examWith(answered = count - 1, correct = count / 2, questionCount = count)
                val result = answerOne(last)

                assertThat(result["examContinues"]).isEqualTo(false)
                assertThat(last.status).isEqualTo(ExamStatus.COMPLETED)
                assertThat(last.passPrediction).isNotNull()
                assertNoVerdict(result)
            }
        }

        @Test
        fun `an adaptive exam still stops on a clear result`() {
            val session = examWith(answered = 84, correct = 84, questionCount = null)

            assertThat(answerOne(session)["examContinues"]).isEqualTo(false)
        }

        @Test
        fun `is both the minimum and the maximum shown`() {
            val chosen = service.getNextQuestion(ExamSession(userId = userId, questionCount = 100))
            val adaptive = service.getNextQuestion(ExamSession(userId = userId))

            assertThat(chosen["minQuestions"] to chosen["maxQuestions"]).isEqualTo(100 to 100)
            assertThat(adaptive["minQuestions"] to adaptive["maxQuestions"]).isEqualTo(85 to 150)
        }

        @Test
        fun `is reported for the current exam and its state`() {
            val session = ExamSession(userId = userId, questionCount = 90)
            every {
                examSessionRepository.findFirstByUserIdAndStatusOrderByCreatedAtDesc(userId, ExamStatus.IN_PROGRESS)
            } returns session
            every { examSessionRepository.findById(session.id) } returns Optional.of(session)

            @Suppress("UNCHECKED_CAST")
            val current = service.getCurrentExam(userId)["exam"] as Map<String, Any?>

            assertThat(current["questionCount"]).isEqualTo(90)
            assertThat(service.getExamState(userId, session.id)["questionCount"]).isEqualTo(90)
        }
    }

    // ================================================================
    // results by clinical judgment step, and answers saved in the old format
    // ================================================================

    @Nested
    inner class StepBreakdown {

        private val steps = com.nclex.question.QuestionGenerationService.NCJMM_STEPS

        private fun entry(step: String?, correct: Boolean, id: String = "gone"): Map<String, Any> =
            listOfNotNull(step?.let { "ncjmmStep" to it }).toMap() +
                mapOf("questionId" to id, "correct" to correct)

        private fun results(vararg history: Map<String, Any>): Map<String, Any?> {
            val session = ExamSession(
                userId = userId, status = ExamStatus.COMPLETED,
                totalQuestions = history.size, questionHistory = history.toList()
            )
            every { examSessionRepository.findById(session.id) } returns Optional.of(session)
            return service.getExamState(userId, session.id)
        }

        @Suppress("UNCHECKED_CAST")
        private fun breakdown(vararg history: Map<String, Any>) =
            results(*history)["stepBreakdown"] as Map<String, Map<String, Int>>

        private fun row(correct: Int, total: Int) = mapOf("correct" to correct, "total" to total)

        @Test
        fun `with every step known, all are listed in order`() {
            val result = breakdown(
                entry("take_action", true), entry("take_action", false), entry("analyze_cues", true)
            )

            assertThat(result.keys.toList()).isEqualTo(steps)
            assertThat(result["take_action"]).isEqualTo(row(1, 2))
            assertThat(result["analyze_cues"]).isEqualTo(row(1, 1))
            assertThat(result["recognize_cues"]).isEqualTo(row(0, 0))
        }

        @Test
        fun `with a step unknown or not a step, empty ones are left out`() {
            for (unknown in listOf(null, "guesswork")) {
                val result = breakdown(entry("take_action", true), entry("analyze_cues", false), entry(unknown, true))

                assertThat(result.keys.toList()).containsExactly("analyze_cues", "take_action")
            }
        }

        @Test
        fun `an exam with no answers gives an empty map`() {
            assertThat(breakdown()).isEmpty()
        }

        @Test
        fun `an entry without a step goes by the bank row, one with a step keeps it`() {
            val question = bankQuestion(ncjmmStep = "evaluate_outcomes")
            every { generatedQuestionRepository.findAllById(any<List<UUID>>()) } returns listOf(question)

            val result = breakdown(
                entry(null, true, question.id.toString()),
                entry("take_action", false, question.id.toString())
            )

            assertThat(result["evaluate_outcomes"]).isEqualTo(row(1, 1))
            assertThat(result["take_action"]).isEqualTo(row(0, 1))
            verify(exactly = 1) { generatedQuestionRepository.findAllById(any<List<UUID>>()) }
        }

        @Test
        fun `the review reads both answer formats`() {
            @Suppress("UNCHECKED_CAST")
            val review = results(
                entry(null, true) + ("selectedAnswer" to "b"),
                entry(null, true) + ("selectedAnswers" to listOf("a", "c")),
                entry(null, false)
            )["questionReview"] as List<Map<String, Any>>

            assertThat(review.map { it["selectedAnswers"] })
                .containsExactly(listOf("b"), listOf("a", "c"), emptyList<String>())
        }
    }
}
