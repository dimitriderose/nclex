package com.nclex.textbook

import com.nclex.config.extractUserId
import com.nclex.exception.ValidationException
import jakarta.servlet.http.HttpServletRequest
import jakarta.validation.Valid
import jakarta.validation.constraints.Max
import jakarta.validation.constraints.Min
import jakarta.validation.constraints.Size
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController

@RestController
@RequestMapping("/api/textbook")
class TextbookController(private val textbookService: TextbookService) {

    /** A POST because a question and its rationale are too long for a URL. */
    @PostMapping("/chapters")
    fun chapters(
        @Valid @RequestBody body: ChapterSearchRequest,
        request: HttpServletRequest
    ): ResponseEntity<List<TextbookChapter>> {
        extractUserId(request)
        val limit = body.limit ?: 1
        val cited = body.source?.let(textbookService::findCited)
        val found = textbookService.findChapters(
            text = body.text.orEmpty(), topic = body.topic, subtopic = body.subtopic, limit = limit
        )
        return ResponseEntity.ok((listOfNotNull(cited) + found).distinct().take(limit))
    }

    /** The Library's search box. A GET, so an admin viewing as a student can search too. */
    @GetMapping("/search")
    fun search(
        @RequestParam(defaultValue = "") q: String,
        request: HttpServletRequest
    ): ResponseEntity<List<TextbookSearchResult>> {
        extractUserId(request)
        val query = q.trim()
        if (query.length !in SEARCH_LENGTH) {
            throw ValidationException("q must be ${SEARCH_LENGTH.first} to ${SEARCH_LENGTH.last} characters")
        }
        return ResponseEntity.ok(textbookService.search(query))
    }
}

private val SEARCH_LENGTH = 2..100
private const val TEXT_MAX_LENGTH = 6000
private const val FIELD_MAX_LENGTH = 255
private const val MAX_LIMIT = 5

data class ChapterSearchRequest(
    @field:Size(max = TEXT_MAX_LENGTH, message = "text must be at most $TEXT_MAX_LENGTH characters")
    val text: String? = null,
    @field:Size(max = FIELD_MAX_LENGTH, message = "topic must be at most $FIELD_MAX_LENGTH characters")
    val topic: String? = null,
    @field:Size(max = FIELD_MAX_LENGTH, message = "subtopic must be at most $FIELD_MAX_LENGTH characters")
    val subtopic: String? = null,
    @field:Size(max = FIELD_MAX_LENGTH, message = "source must be at most $FIELD_MAX_LENGTH characters")
    val source: String? = null,
    @field:Min(1, message = "limit must be >= 1")
    @field:Max(MAX_LIMIT.toLong(), message = "limit must be <= $MAX_LIMIT")
    val limit: Int? = null
)
