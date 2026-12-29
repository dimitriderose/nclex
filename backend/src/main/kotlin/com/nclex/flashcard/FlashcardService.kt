package com.nclex.flashcard

import com.nclex.config.RateLimitService
import com.nclex.exception.RateLimitException
import com.nclex.exception.ValidationException
import com.nclex.model.FlagCategory
import com.nclex.model.FlaggedQuestion
import com.nclex.repository.FlaggedQuestionRepository
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.stereotype.Service
import java.security.MessageDigest
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

data class FlashcardResult(val card: FlaggedQuestion, val created: Boolean)

// (?U) also collapses non-ASCII spaces, such as the non-breaking space.
private val WHITESPACE = Regex("(?U)\\s+")

/** What a flashcard's rationale_hash holds. */
internal fun hashRationale(rationale: String): String {
    val normalized = rationale.trim().replace(WHITESPACE, " ")
    return MessageDigest.getInstance("SHA-256")
        .digest(normalized.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it) }
}

// Deliberately not @Transactional: no DB transaction (or pooled connection) is held open
// while waiting on Claude. Each repository call runs in its own transaction.
@Service
class FlashcardService(
    private val flaggedQuestionRepository: FlaggedQuestionRepository,
    private val rateLimitService: RateLimitService,
    private val flashcardGenerator: FlashcardGenerator
) {

    fun createCard(userId: UUID, request: CreateFlashcardRequest, zone: ZoneId): FlashcardResult {
        val topic = required(request.topic, "Topic", MAX_TOPIC)
        val rationale = required(request.rationale, "Rationale", MAX_RATIONALE)
        val stem = optional(request.stem, "Question stem", MAX_STEM)
        val source = optional(request.source, "Source", MAX_SOURCE)
        val hash = hashRationale(rationale)

        findCard(userId, hash)?.let { return FlashcardResult(it, created = false) }

        if (!rateLimitService.tryConsumeFlashcard(userId.toString())) {
            throw RateLimitException("You've made a lot of flashcards this hour. Please try again later.")
        }
        val content = flashcardGenerator.generate(rationale, stem)

        val card = FlaggedQuestion(
            userId = userId,
            topic = topic,
            question = buildMap {
                put("front", content.front)
                put("back", content.back)
                source?.let { put("source", it) }
            },
            category = FlagCategory.FLASHCARD,
            nextReviewDate = LocalDate.now(zone).plusDays(1).atStartOfDay(zone).toInstant(),
            rationaleHash = hash
        )
        return try {
            FlashcardResult(flaggedQuestionRepository.save(card), created = true)
        } catch (e: DataIntegrityViolationException) {
            // A simultaneous request saved this card first (unique index).
            FlashcardResult(findCard(userId, hash) ?: throw e, created = false)
        }
    }

    private fun findCard(userId: UUID, hash: String): FlaggedQuestion? =
        flaggedQuestionRepository.findByUserIdAndCategoryAndRationaleHash(userId, FlagCategory.FLASHCARD, hash)

    private fun required(value: String?, name: String, max: Int): String =
        optional(value, name, max) ?: throw ValidationException("$name is required")

    private fun optional(value: String?, name: String, max: Int): String? {
        val trimmed = value?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        if (trimmed.length > max) throw ValidationException("$name must be $max characters or fewer")
        return trimmed
    }

    private companion object {
        const val MAX_TOPIC = 255
        const val MAX_RATIONALE = 10_000
        const val MAX_STEM = 5_000
        const val MAX_SOURCE = 255
    }
}
