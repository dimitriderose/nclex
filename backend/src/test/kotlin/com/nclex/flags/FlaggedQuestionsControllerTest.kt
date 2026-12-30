package com.nclex.flags

import com.nclex.audit.AuditLogger
import com.nclex.exception.NotFoundException
import com.nclex.exception.UnauthorizedException
import com.nclex.exception.ValidationException
import com.nclex.model.AuditLog
import com.nclex.model.FlagCategory
import com.nclex.model.FlaggedQuestion
import com.nclex.model.GeneratedQuestion
import com.nclex.repository.FlaggedQuestionRepository
import com.nclex.repository.GeneratedQuestionRepository
import io.mockk.*
import jakarta.servlet.http.HttpServletRequest
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Nested
import org.junit.jupiter.api.Test
import org.springframework.data.domain.PageImpl
import org.springframework.data.domain.Pageable
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeParseException
import java.util.*

class FlaggedQuestionsControllerTest {

    private val flaggedQuestionRepository: FlaggedQuestionRepository = mockk()
    private val auditLogger: AuditLogger = mockk()
    private val generatedQuestionRepository: GeneratedQuestionRepository = mockk()
    private val httpRequest: HttpServletRequest = mockk()

    private lateinit var controller: FlaggedQuestionsController
    private val userId = UUID.randomUUID()

    @BeforeEach
    fun setUp() {
        every { auditLogger.log(any(), any(), any(), any(), any()) } returns AuditLog(eventType = "test")
        controller = FlaggedQuestionsController(flaggedQuestionRepository, generatedQuestionRepository, auditLogger)
    }

    private fun mockAuth() {
        every { httpRequest.getAttribute("userId") } returns userId
    }

    private fun createFlag(
        category: FlagCategory = FlagCategory.REVIEW,
        topic: String = "Pharmacology"
    ) = FlaggedQuestion(
        userId = userId,
        topic = topic,
        question = mapOf("stem" to "test question"),
        category = category,
        notes = "test notes"
    )

    // ── extractUserId ───────────────────────────────────────────────

    @Nested
    inner class ExtractUserId {

        @Test
        fun `no userId attribute throws UnauthorizedException`() {
            every { httpRequest.getAttribute("userId") } returns null

            assertThatThrownBy {
                controller.getFlags(null, null, 0, 50, httpRequest)
            }.isInstanceOf(UnauthorizedException::class.java)
        }

        @Test
        fun `wrong type attribute throws UnauthorizedException`() {
            every { httpRequest.getAttribute("userId") } returns "not-a-uuid"

            assertThatThrownBy {
                controller.getFlags(null, null, 0, 50, httpRequest)
            }.isInstanceOf(UnauthorizedException::class.java)
        }
    }

    // ── getFlags ────────────────────────────────────────────────────

    @Nested
    inner class GetFlags {

        @Test
        fun `by category filters correctly`() {
            mockAuth()
            val flags = listOf(createFlag(FlagCategory.BOOKMARK))
            every { flaggedQuestionRepository.findByUserIdAndCategory(userId, FlagCategory.BOOKMARK, any<Pageable>()) } returns PageImpl(flags)

            val result = controller.getFlags(FlagCategory.BOOKMARK, null, 0, 50, httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body!!.content).hasSize(1)
            verify { flaggedQuestionRepository.findByUserIdAndCategory(userId, FlagCategory.BOOKMARK, any<Pageable>()) }
        }

        @Test
        fun `by topic filters correctly`() {
            mockAuth()
            val flags = listOf(createFlag(topic = "Cardiology"))
            every { flaggedQuestionRepository.findByUserIdAndTopic(userId, "Cardiology", any<Pageable>()) } returns PageImpl(flags)

            val result = controller.getFlags(null, "Cardiology", 0, 50, httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body!!.content).hasSize(1)
            verify { flaggedQuestionRepository.findByUserIdAndTopic(userId, "Cardiology", any<Pageable>()) }
        }

        @Test
        fun `no filter returns all flags`() {
            mockAuth()
            val flags = listOf(createFlag(), createFlag(FlagCategory.HARD))
            every { flaggedQuestionRepository.findByUserId(userId, any<Pageable>()) } returns PageImpl(flags)

            val result = controller.getFlags(null, null, 0, 50, httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body!!.content).hasSize(2)
            verify { flaggedQuestionRepository.findByUserId(userId, any<Pageable>()) }
        }

        @Test
        fun `category takes precedence over topic when both provided`() {
            mockAuth()
            val flags = listOf(createFlag(FlagCategory.WRONG))
            every { flaggedQuestionRepository.findByUserIdAndCategory(userId, FlagCategory.WRONG, any<Pageable>()) } returns PageImpl(flags)

            val result = controller.getFlags(FlagCategory.WRONG, "Pharmacology", 0, 50, httpRequest)

            assertThat(result.body!!.content).hasSize(1)
            verify { flaggedQuestionRepository.findByUserIdAndCategory(userId, FlagCategory.WRONG, any<Pageable>()) }
            verify(exactly = 0) { flaggedQuestionRepository.findByUserIdAndTopic(any(), any(), any<Pageable>()) }
        }
    }

    // ── createFlag ──────────────────────────────────────────────────

    @Nested
    inner class CreateFlag {

        @Test
        fun `success returns 201`() {
            mockAuth()
            val body = CreateFlagRequest(
                topic = "Cardiology",
                question = mapOf("stem" to "test"),
                category = FlagCategory.REVIEW,
                notes = "review later"
            )

            every { flaggedQuestionRepository.save(any()) } answers { firstArg() }

            val result = controller.createFlag(body, httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(201)
            assertThat(result.body!!.topic).isEqualTo("Cardiology")
            assertThat(result.body!!.category).isEqualTo(FlagCategory.REVIEW)
            verify { auditLogger.log(eq("QUESTION_FLAGGED"), eq(userId), any(), any(), any()) }
        }
    }

    // ── updateFlag ──────────────────────────────────────────────────

    @Nested
    inner class UpdateFlag {

        @Test
        fun `success updates flag`() {
            mockAuth()
            val flagId = UUID.randomUUID()
            val flag = createFlag()
            val body = UpdateFlagRequest(category = FlagCategory.HARD, notes = "updated notes")

            every { flaggedQuestionRepository.findById(flagId) } returns Optional.of(flag)
            every { flaggedQuestionRepository.save(any()) } answers { firstArg() }

            val result = controller.updateFlag(flagId, body, httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body!!.category).isEqualTo(FlagCategory.HARD)
            assertThat(result.body!!.notes).isEqualTo("updated notes")
            verify { auditLogger.log(eq("FLAG_UPDATED"), eq(userId), any(), any(), any()) }
        }

        @Test
        fun `not found throws NotFoundException`() {
            mockAuth()
            val flagId = UUID.randomUUID()
            val body = UpdateFlagRequest(notes = "test")

            every { flaggedQuestionRepository.findById(flagId) } returns Optional.empty()

            assertThatThrownBy {
                controller.updateFlag(flagId, body, httpRequest)
            }.isInstanceOf(NotFoundException::class.java)
        }

        @Test
        fun `flag owned by different user throws NotFoundException`() {
            mockAuth()
            val flagId = UUID.randomUUID()
            val otherUserFlag = FlaggedQuestion(
                userId = UUID.randomUUID(), // different user
                topic = "Pharm",
                question = emptyMap(),
                category = FlagCategory.REVIEW
            )
            val body = UpdateFlagRequest(notes = "test")

            every { flaggedQuestionRepository.findById(flagId) } returns Optional.of(otherUserFlag)

            assertThatThrownBy {
                controller.updateFlag(flagId, body, httpRequest)
            }.isInstanceOf(NotFoundException::class.java)
        }

        @Test
        fun `update with null category does not change category`() {
            mockAuth()
            val flagId = UUID.randomUUID()
            val flag = createFlag(category = FlagCategory.REVIEW)
            val body = UpdateFlagRequest(category = null, notes = "updated")

            every { flaggedQuestionRepository.findById(flagId) } returns Optional.of(flag)
            every { flaggedQuestionRepository.save(any()) } answers { firstArg() }

            val result = controller.updateFlag(flagId, body, httpRequest)

            assertThat(result.body!!.category).isEqualTo(FlagCategory.REVIEW) // unchanged
            assertThat(result.body!!.notes).isEqualTo("updated")
        }

        @Test
        fun `update with null notes does not change notes`() {
            mockAuth()
            val flagId = UUID.randomUUID()
            val flag = createFlag()
            val body = UpdateFlagRequest(category = FlagCategory.HARD, notes = null)

            every { flaggedQuestionRepository.findById(flagId) } returns Optional.of(flag)
            every { flaggedQuestionRepository.save(any()) } answers { firstArg() }

            val result = controller.updateFlag(flagId, body, httpRequest)

            assertThat(result.body!!.category).isEqualTo(FlagCategory.HARD)
            assertThat(result.body!!.notes).isEqualTo("test notes") // original unchanged
        }
    }

    // ── updateFlagReview ────────────────────────────────────────────
    // PATCH /api/flags/{id}/review — Phase 4 durable SM-2: persists spaced-repetition
    // review state pushed by spacedRepetitionService.pushReviewState. Mirrors updateFlag's
    // ownership check (404 for both missing and other-user-owned flags — see its tests).

    @Nested
    inner class UpdateFlagReview {

        @Test
        fun `persists all SM-2 fields and refreshes updatedAt`() {
            mockAuth()
            val flagId = UUID.randomUUID()
            val flag = createFlag()
            val originalUpdatedAt = flag.updatedAt
            val nextReview = "2026-06-10T12:00:00Z"
            val lastReviewed = "2026-06-07T08:30:00Z"
            val body = UpdateFlagReviewRequest(
                easinessFactor = 2.7,
                repetitionCount = 3,
                intervalDays = 6,
                nextReviewDate = nextReview,
                lastReviewedAt = lastReviewed
            )

            every { flaggedQuestionRepository.findById(flagId) } returns Optional.of(flag)
            every { flaggedQuestionRepository.save(any()) } answers { firstArg() }

            val result = controller.updateFlagReview(flagId, body, httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            val updated = result.body!!
            assertThat(updated.easinessFactor).isEqualTo(2.7)
            assertThat(updated.repetitionCount).isEqualTo(3)
            assertThat(updated.intervalDays).isEqualTo(6)
            assertThat(updated.nextReviewDate).isEqualTo(Instant.parse(nextReview))
            assertThat(updated.lastReviewedAt).isEqualTo(Instant.parse(lastReviewed))
            assertThat(updated.updatedAt).isAfterOrEqualTo(originalUpdatedAt)
            verify { auditLogger.log(eq("FLAG_REVIEW_UPDATED"), eq(userId), any(), any(), any()) }
        }

        @Test
        fun `a review older than the stored one changes nothing and is not audited`() {
            mockAuth()
            val flagId = UUID.randomUUID()
            val flag = createFlag()
            val stored = Instant.parse("2026-06-07T08:30:00Z")
            flag.lastReviewedAt = stored
            flag.repetitionCount = 2
            val body = UpdateFlagReviewRequest(2.0, 0, 1, "2026-06-08T00:00:00Z", "2026-06-07T08:29:59Z")
            every { flaggedQuestionRepository.findById(flagId) } returns Optional.of(flag)

            val result = controller.updateFlagReview(flagId, body, httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body!!.repetitionCount).isEqualTo(2)
            assertThat(result.body!!.lastReviewedAt).isEqualTo(stored)
            verify(exactly = 0) { flaggedQuestionRepository.save(any()) }
            verify(exactly = 0) { auditLogger.log(any(), any(), any(), any(), any()) }
        }

        @Test
        fun `null dates are persisted as null without parse exception`() {
            mockAuth()
            val flagId = UUID.randomUUID()
            val flag = createFlag()
            val body = UpdateFlagReviewRequest(
                easinessFactor = 2.5,
                repetitionCount = 0,
                intervalDays = 1,
                nextReviewDate = null,
                lastReviewedAt = null
            )

            every { flaggedQuestionRepository.findById(flagId) } returns Optional.of(flag)
            every { flaggedQuestionRepository.save(any()) } answers { firstArg() }

            val result = controller.updateFlagReview(flagId, body, httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body!!.nextReviewDate).isNull()
            assertThat(result.body!!.lastReviewedAt).isNull()
        }

        @Test
        fun `not found throws NotFoundException`() {
            mockAuth()
            val flagId = UUID.randomUUID()
            val body = UpdateFlagReviewRequest(
                easinessFactor = 2.5,
                repetitionCount = 1,
                intervalDays = 1,
                nextReviewDate = null,
                lastReviewedAt = null
            )

            every { flaggedQuestionRepository.findById(flagId) } returns Optional.empty()

            assertThatThrownBy {
                controller.updateFlagReview(flagId, body, httpRequest)
            }.isInstanceOf(NotFoundException::class.java)

            verify(exactly = 0) { flaggedQuestionRepository.save(any()) }
        }

        @Test
        fun `flag owned by different user throws NotFoundException`() {
            mockAuth()
            val flagId = UUID.randomUUID()
            val otherUserFlag = FlaggedQuestion(
                userId = UUID.randomUUID(), // different user
                topic = "Pharm",
                question = emptyMap(),
                category = FlagCategory.REVIEW
            )
            val body = UpdateFlagReviewRequest(
                easinessFactor = 2.5,
                repetitionCount = 1,
                intervalDays = 1,
                nextReviewDate = null,
                lastReviewedAt = null
            )

            every { flaggedQuestionRepository.findById(flagId) } returns Optional.of(otherUserFlag)

            assertThatThrownBy {
                controller.updateFlagReview(flagId, body, httpRequest)
            }.isInstanceOf(NotFoundException::class.java)

            verify(exactly = 0) { flaggedQuestionRepository.save(any()) }
        }

        @Test
        fun `malformed date string propagates DateTimeParseException`() {
            // FINDING: updateFlagReview parses nextReviewDate/lastReviewedAt with
            // Instant.parse(...) directly — a DateTimeParseException is a plain
            // RuntimeException, NOT an NclexException, so GlobalExceptionHandler's
            // NclexException branch can't catch it; it falls through to the generic
            // Exception handler and is mapped to a 500 ("An unexpected error occurred")
            // rather than a 400. A malformed client-supplied date string therefore
            // surfaces as a server error, not a validation error — likely worth a
            // try/catch -> ValidationException (400) in the controller.
            mockAuth()
            val flagId = UUID.randomUUID()
            val flag = createFlag()
            val body = UpdateFlagReviewRequest(
                easinessFactor = 2.5,
                repetitionCount = 1,
                intervalDays = 1,
                nextReviewDate = "not-a-date",
                lastReviewedAt = null
            )

            every { flaggedQuestionRepository.findById(flagId) } returns Optional.of(flag)

            assertThatThrownBy {
                controller.updateFlagReview(flagId, body, httpRequest)
            }.isInstanceOf(DateTimeParseException::class.java)

            verify(exactly = 0) { flaggedQuestionRepository.save(any()) }
        }
    }

    // ── flashcards ──────────────────────────────────────────────────

    @Nested
    inner class FlashcardGuards {

        @Test
        fun `create with FLASHCARD category is refused`() {
            mockAuth()
            val body = CreateFlagRequest(topic = "Pharm", question = emptyMap(), category = FlagCategory.FLASHCARD)

            assertThatThrownBy { controller.createFlag(body, httpRequest) }
                .isInstanceOf(ValidationException::class.java)

            verify(exactly = 0) { flaggedQuestionRepository.save(any()) }
        }

        @Test
        fun `update cannot turn a flag into a flashcard or a flashcard into a flag`() {
            mockAuth()
            val flagId = UUID.randomUUID()
            listOf(
                createFlag(FlagCategory.REVIEW) to FlagCategory.FLASHCARD,
                createFlag(FlagCategory.FLASHCARD) to FlagCategory.HARD
            ).forEach { (flag, target) ->
                every { flaggedQuestionRepository.findById(flagId) } returns Optional.of(flag)
                val original = flag.category

                assertThatThrownBy {
                    controller.updateFlag(flagId, UpdateFlagRequest(category = target), httpRequest)
                }.isInstanceOf(ValidationException::class.java)

                assertThat(flag.category).isEqualTo(original)
            }
            verify(exactly = 0) { flaggedQuestionRepository.save(any()) }
        }

        @Test
        fun `notes on a flashcard can still be updated`() {
            mockAuth()
            val flagId = UUID.randomUUID()
            every { flaggedQuestionRepository.findById(flagId) } returns Optional.of(createFlag(FlagCategory.FLASHCARD))
            every { flaggedQuestionRepository.save(any()) } answers { firstArg() }

            val result = controller.updateFlag(flagId, UpdateFlagRequest(notes = "mnemonic"), httpRequest)

            assertThat(result.body!!.notes).isEqualTo("mnemonic")
        }
    }

    // ── flags on a bank question ────────────────────────────────────

    @Nested
    inner class QuestionFlags {

        private val zone = ZoneId.of("Pacific/Auckland")

        private fun bankQuestion(
            ncjmmStep: String? = "take_action",
            source: String? = "openFDA",
            correctAnswer: Map<String, Any> = mapOf("correctOptionIds" to listOf("A"))
        ) = GeneratedQuestion(
            topic = "Pharm",
            questionType = "mc",
            difficulty = "hard",
            ncjmmStep = ncjmmStep,
            stem = "Which first?",
            options = listOf(mapOf("id" to "A", "text" to "x", "isCorrect" to true)),
            correctAnswer = correctAnswer,
            rationale = "Because.",
            source = source,
            contentHash = "hash"
        )

        private fun given(question: GeneratedQuestion, existing: FlaggedQuestion? = null) {
            mockAuth()
            every { generatedQuestionRepository.findById(question.id) } returns Optional.of(question)
            every {
                flaggedQuestionRepository.findByUserIdAndQuestionIdAndCategoryIn(userId, question.id, FlagCategory.STUDENT_FLAGS)
            } returns existing
            every { flaggedQuestionRepository.save(any()) } answers { firstArg() }
            every { flaggedQuestionRepository.delete(any<FlaggedQuestion>()) } just Runs
            every { flaggedQuestionRepository.flush() } just Runs
        }

        private fun set(questionId: UUID, category: String?) =
            controller.setQuestionFlag(questionId, SetQuestionFlagRequest(category), zone.id, httpRequest)

        @Test
        fun `student flags are guessed, confused and review later`() {
            assertThat(FlagCategory.STUDENT_FLAGS)
                .containsExactlyInAnyOrder(FlagCategory.GUESSED, FlagCategory.CONFUSED, FlagCategory.REVIEW)
        }

        @Test
        fun `GET gives the category, or null without a flag`() {
            val question = bankQuestion()
            given(question, existing = createFlag(FlagCategory.GUESSED))
            assertThat(controller.getQuestionFlag(question.id, httpRequest).body)
                .isEqualTo(mapOf("category" to FlagCategory.GUESSED))

            given(question)
            assertThat(controller.getQuestionFlag(question.id, httpRequest).body).isEqualTo(mapOf("category" to null))
        }

        @Test
        fun `PUT schedules the first review from the start of the local day`() {
            val question = bankQuestion()
            given(question)

            mapOf("CONFUSED" to 1, "GUESSED" to 3, "REVIEW" to 7).forEach { (category, days) ->
                val before = LocalDate.now(zone)
                val flag = set(question.id, category).body!!

                assertThat(flag.category.name).isEqualTo(category)
                assertThat(flag.intervalDays).isEqualTo(days)
                assertThat(flag.nextReviewDate).isIn(
                    listOf(before, LocalDate.now(zone)).map { it.plusDays(days.toLong()).atStartOfDay(zone).toInstant() }
                )
            }
        }

        @Test
        fun `PUT stores the bank question's content`() {
            val question = bankQuestion()
            given(question)

            val flag = set(question.id, "CONFUSED").body!!

            assertThat(flag.userId).isEqualTo(userId)
            assertThat(flag.questionId).isEqualTo(question.id)
            assertThat(flag.topic).isEqualTo("Pharm")
            assertThat(flag.question).isEqualTo(
                mapOf(
                    "stem" to "Which first?",
                    "options" to question.options,
                    "rationale" to "Because.",
                    "type" to "mc",
                    "difficulty" to "hard",
                    "ncjmmStep" to "take_action",
                    "ncjmmValidated" to true,
                    "source" to "openFDA",
                    "sourceKey" to "Pharm"
                )
            )
            verify { auditLogger.log(eq("QUESTION_FLAGGED"), eq(userId), any(), any(), any()) }
        }

        @Test
        fun `PUT leaves out what the bank row lacks and keeps a dosage calculation`() {
            val calculation = mapOf("correctAnswer" to 25.0)
            val question = bankQuestion(ncjmmStep = null, source = null, correctAnswer = mapOf("calculation" to calculation))
            given(question)

            val content = set(question.id, "GUESSED").body!!.question

            assertThat(content).containsEntry("calculation", calculation)
            assertThat(content).doesNotContainKeys("ncjmmStep", "ncjmmValidated", "source", "sourceKey")
        }

        @Test
        fun `a mastered flag reads as no flag, and PUT with its category starts over`() {
            val question = bankQuestion()
            val mastered = createFlag(FlagCategory.GUESSED).apply { repetitionCount = 3 }
            given(question, mastered)

            assertThat(controller.getQuestionFlag(question.id, httpRequest).body).isEqualTo(mapOf("category" to null))
            val flag = set(question.id, "GUESSED").body!!

            assertThat(flag.id).isNotEqualTo(mastered.id)
            assertThat(flag.repetitionCount).isZero()
            verify { flaggedQuestionRepository.delete(mastered) }
        }

        @Test
        fun `PUT with another category replaces the row, deleting before inserting`() {
            val question = bankQuestion()
            val existing = createFlag(FlagCategory.GUESSED)
            given(question, existing)

            val flag = set(question.id, "CONFUSED").body!!

            assertThat(flag.id).isNotEqualTo(existing.id)
            verifyOrder {
                flaggedQuestionRepository.delete(existing)
                flaggedQuestionRepository.flush()
                flaggedQuestionRepository.save(any())
            }
        }

        @Test
        fun `PUT refuses other categories`() {
            val question = bankQuestion()
            given(question)

            listOf("WRONG", "FLASHCARD", "HARD", "BOOKMARK", "NOPE", null).forEach {
                assertThatThrownBy { set(question.id, it) }.isInstanceOf(ValidationException::class.java)
            }
            verify(exactly = 0) { flaggedQuestionRepository.save(any()) }
        }

        @Test
        fun `PUT on a question that is not in the bank is a 404`() {
            mockAuth()
            val questionId = UUID.randomUUID()
            every { generatedQuestionRepository.findById(questionId) } returns Optional.empty()

            assertThatThrownBy { set(questionId, "REVIEW") }.isInstanceOf(NotFoundException::class.java)
        }

        @Test
        fun `DELETE removes the student flag and succeeds without one`() {
            val question = bankQuestion()
            val existing = createFlag(FlagCategory.CONFUSED)
            given(question, existing)

            assertThat(controller.deleteQuestionFlag(question.id, httpRequest).statusCode.value()).isEqualTo(200)
            given(question)
            assertThat(controller.deleteQuestionFlag(question.id, httpRequest).statusCode.value()).isEqualTo(200)

            verify(exactly = 1) { flaggedQuestionRepository.delete(existing) }
            verify(exactly = 1) { auditLogger.log(eq("FLAG_DELETED"), eq(userId), any(), any(), any()) }
        }
    }

    // ── deleteFlag ──────────────────────────────────────────────────

    @Nested
    inner class DeleteFlag {

        @Test
        fun `success deletes and returns message`() {
            mockAuth()
            val flagId = UUID.randomUUID()

            every { flaggedQuestionRepository.deleteByIdAndUserId(flagId, userId) } returns 1

            val result = controller.deleteFlag(flagId, httpRequest)

            assertThat(result.statusCode.value()).isEqualTo(200)
            assertThat(result.body!!["message"]).isEqualTo("Deleted successfully")
            verify { auditLogger.log(eq("FLAG_DELETED"), eq(userId), any(), any(), any()) }
        }

        @Test
        fun `not found throws NotFoundException`() {
            mockAuth()
            val flagId = UUID.randomUUID()

            every { flaggedQuestionRepository.deleteByIdAndUserId(flagId, userId) } returns 0

            assertThatThrownBy {
                controller.deleteFlag(flagId, httpRequest)
            }.isInstanceOf(NotFoundException::class.java)
        }
    }
}
