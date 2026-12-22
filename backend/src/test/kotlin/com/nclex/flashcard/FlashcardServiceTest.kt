package com.nclex.flashcard

import com.nclex.config.RateLimitService
import com.nclex.exception.ExternalServiceException
import com.nclex.exception.RateLimitException
import com.nclex.exception.ValidationException
import com.nclex.model.FlagCategory
import com.nclex.model.FlaggedQuestion
import com.nclex.repository.FlaggedQuestionRepository
import io.mockk.*
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.dao.DataIntegrityViolationException
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

class FlashcardServiceTest {

    private val repository: FlaggedQuestionRepository = mockk()
    private val rateLimitService: RateLimitService = mockk()
    private val generator: FlashcardGenerator = mockk()
    private val service = FlashcardService(repository, rateLimitService, generator)

    private val userId = UUID.randomUUID()
    private val zone = ZoneId.of("Pacific/Auckland")
    private val request = CreateFlashcardRequest(topic = " Pharm ", rationale = " Protamine reverses heparin. ")

    @BeforeEach
    fun setUp() {
        every { repository.findByUserIdAndCategoryAndRationaleHash(userId, FlagCategory.FLASHCARD, any()) } returns null
        every { repository.save(any()) } answers { firstArg() }
        every { rateLimitService.tryConsumeFlashcard(userId.toString()) } returns true
        every { generator.generate(any(), any()) } returns FlashcardContent("Q", "A")
    }

    private fun existingCard() = FlaggedQuestion(userId = userId, topic = "Pharm", category = FlagCategory.FLASHCARD)

    @Test
    fun `makes a card due at the start of tomorrow in the student's zone`() {
        fun tomorrow() = LocalDate.now(zone).plusDays(1).atStartOfDay(zone).toInstant()
        val before = tomorrow()

        val (card, created) = service.createCard(userId, request.copy(source = " openFDA "), zone)

        assertThat(created).isTrue()
        assertThat(card.userId).isEqualTo(userId)
        assertThat(card.topic).isEqualTo("Pharm")
        assertThat(card.category).isEqualTo(FlagCategory.FLASHCARD)
        assertThat(card.question).isEqualTo(mapOf("front" to "Q", "back" to "A", "source" to "openFDA"))
        assertThat(card.nextReviewDate).isBetween(before, tomorrow())
        assertThat(card.repetitionCount).isZero()
        assertThat(card.rationaleHash).hasSize(64)
        verify { generator.generate("Protamine reverses heparin.", null) }
    }

    @Test
    fun `leaves out a blank source`() {
        val card = service.createCard(userId, request.copy(source = "  ", stem = "  "), zone).card

        assertThat(card.question).containsOnlyKeys("front", "back")
    }

    @Test
    fun `hash ignores differences in whitespace`() {
        val first = service.createCard(userId, request, zone).card
        val second = service.createCard(
            userId, request.copy(rationale = "Protamine \n\t reverses\u00a0 heparin."), zone
        ).card

        assertThat(second.rationaleHash).isEqualTo(first.rationaleHash)
    }

    @Test
    fun `existing card is returned without rate limit or Claude`() {
        val existing = existingCard()
        every { repository.findByUserIdAndCategoryAndRationaleHash(userId, FlagCategory.FLASHCARD, any()) } returns existing

        assertThat(service.createCard(userId, request, zone)).isEqualTo(FlashcardResult(existing, false))

        verify(exactly = 0) { rateLimitService.tryConsumeFlashcard(any()) }
        verify(exactly = 0) { generator.generate(any(), any()) }
        verify(exactly = 0) { repository.save(any()) }
    }

    @Test
    fun `rate limit stops before Claude`() {
        every { rateLimitService.tryConsumeFlashcard(any()) } returns false

        assertThatThrownBy { service.createCard(userId, request, zone) }
            .isInstanceOf(RateLimitException::class.java)
            .hasMessage("You've made a lot of flashcards this hour. Please try again later.")

        verify(exactly = 0) { generator.generate(any(), any()) }
    }

    @Test
    fun `nothing is saved when Claude fails`() {
        every { generator.generate(any(), any()) } throws ExternalServiceException("nope")

        assertThatThrownBy { service.createCard(userId, request, zone) }
            .isInstanceOf(ExternalServiceException::class.java)

        verify(exactly = 0) { repository.save(any()) }
    }

    @Test
    fun `losing a race returns the other request's card`() {
        val other = existingCard()
        every {
            repository.findByUserIdAndCategoryAndRationaleHash(userId, FlagCategory.FLASHCARD, any())
        } returnsMany listOf(null, other)
        every { repository.save(any()) } throws DataIntegrityViolationException("duplicate")

        assertThat(service.createCard(userId, request, zone)).isEqualTo(FlashcardResult(other, false))
    }

    @Test
    fun `other integrity violations are not swallowed`() {
        every { repository.save(any()) } throws DataIntegrityViolationException("no such user")

        assertThatThrownBy { service.createCard(userId, request, zone) }
            .isInstanceOf(DataIntegrityViolationException::class.java)
    }

    @Test
    fun `invalid input is refused with a clear message`() {
        listOf(
            request.copy(topic = null) to "Topic is required",
            request.copy(topic = "  ") to "Topic is required",
            request.copy(rationale = null) to "Rationale is required",
            request.copy(rationale = " \n ") to "Rationale is required",
            request.copy(topic = "t".repeat(256)) to "Topic must be 255 characters or fewer",
            request.copy(rationale = "r".repeat(10_001)) to "Rationale must be 10000 characters or fewer",
            request.copy(stem = "s".repeat(5_001)) to "Question stem must be 5000 characters or fewer",
            request.copy(source = "s".repeat(256)) to "Source must be 255 characters or fewer"
        ).forEach { (body, message) ->
            assertThatThrownBy { service.createCard(userId, body, zone) }
                .isInstanceOf(ValidationException::class.java)
                .hasMessage(message)
        }
        verify(exactly = 0) { generator.generate(any(), any()) }
    }

    @Test
    fun `values at the size limits are accepted`() {
        val body = CreateFlashcardRequest("t".repeat(255), "r".repeat(10_000), "s".repeat(5_000), "u".repeat(255))

        assertThat(service.createCard(userId, body, zone).created).isTrue()
    }
}
