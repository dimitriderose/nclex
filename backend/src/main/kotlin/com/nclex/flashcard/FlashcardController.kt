package com.nclex.flashcard

import com.nclex.audit.AuditLogger
import com.nclex.config.extractUserId
import com.nclex.config.parseZone
import com.nclex.model.FlaggedQuestion
import jakarta.servlet.http.HttpServletRequest
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*

// Fields are nullable so that a missing or null value is a 400 from the service, not a
// deserialization error.
data class CreateFlashcardRequest(
    val topic: String? = null,
    val rationale: String? = null,
    val stem: String? = null,
    val source: String? = null
)

@RestController
@RequestMapping("/api/flashcards")
class FlashcardController(
    private val flashcardService: FlashcardService,
    private val auditLogger: AuditLogger
) {

    /** 201 with a new card, or 200 with the card this student already has for the rationale. */
    @PostMapping
    fun createFlashcard(
        @RequestBody body: CreateFlashcardRequest,
        @RequestParam(defaultValue = "UTC") timeZone: String,
        request: HttpServletRequest
    ): ResponseEntity<FlaggedQuestion> {
        val userId = extractUserId(request)
        val (card, created) = flashcardService.createCard(userId, body, parseZone(timeZone))
        if (created) {
            auditLogger.log(
                eventType = "FLASHCARD_CREATED",
                userId = userId,
                metadata = mapOf("topic" to card.topic)
            )
        }
        return ResponseEntity.status(if (created) 201 else 200).body(card)
    }
}
