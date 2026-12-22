package com.nclex.stats

import com.nclex.config.extractUserId
import com.nclex.config.parseZone
import jakarta.servlet.http.HttpServletRequest
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*

/** timeZone is the student's IANA zone; it decides which day each answer counts for. */
@RestController
@RequestMapping("/api/progress")
class ProgressController(private val progressService: ProgressService) {

    @GetMapping
    fun getProgress(
        @RequestParam(defaultValue = "UTC") timeZone: String,
        request: HttpServletRequest
    ): ResponseEntity<Progress> =
        ResponseEntity.ok(progressService.getProgress(extractUserId(request), parseZone(timeZone)))
}
