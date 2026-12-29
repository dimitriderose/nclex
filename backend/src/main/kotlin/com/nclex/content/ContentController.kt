package com.nclex.content

import com.nclex.exception.NotFoundException
import com.nclex.model.ContentCache
import com.nclex.repository.ContentCacheRepository
import jakarta.servlet.http.HttpServletRequest
import jakarta.validation.constraints.Size
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*
import java.time.Instant

/** Read only: the cache is written by ContentCacheRefreshService alone. */
@RestController
@RequestMapping("/api/content")
class ContentController(
    private val contentCacheRepository: ContentCacheRepository
) {
    @GetMapping("/{key}")
    fun getContent(
        @PathVariable key: String,
        request: HttpServletRequest
    ): ResponseEntity<ContentCache> {
        val content = contentCacheRepository.findByContentKey(key)
            ?: throw NotFoundException("Content not found: $key")

        // Check expiry
        if (content.expiresAt.isBefore(Instant.now())) {
            throw NotFoundException("Content expired: $key")
        }

        return ResponseEntity.ok(content)
    }

    @GetMapping("/search")
    fun searchContent(
        @RequestParam q: String,
        request: HttpServletRequest
    ): ResponseEntity<List<ContentCache>> {
        val results = contentCacheRepository.searchByKeyOrSource(q, Instant.now())
        return ResponseEntity.ok(results)
    }

    @PostMapping("/bulk")
    fun bulkGetContent(
        @RequestBody body: BulkKeysRequest,
        request: HttpServletRequest
    ): ResponseEntity<List<ContentCache>> {
        val results = contentCacheRepository.findByContentKeyIn(body.keys)
            .filter { it.expiresAt.isAfter(Instant.now()) }
        return ResponseEntity.ok(results)
    }
}

data class BulkKeysRequest(
    @field:Size(max = 100) val keys: List<String>
)
