package com.nclex.ngn

import com.nclex.config.extractUserId
import com.nclex.exception.ValidationException
import jakarta.servlet.http.HttpServletRequest
import jakarta.validation.Valid
import jakarta.validation.constraints.Max
import jakarta.validation.constraints.Min
import jakarta.validation.constraints.NotBlank
import jakarta.validation.constraints.NotNull
import jakarta.validation.constraints.Size
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*
import java.time.Instant

/** Everything is nullable so that a missing field is a 400, not an unreadable body. */
data class NgnResultRequest(
    @field:NotBlank @field:Size(max = 100) val caseId: String? = null,
    @field:NotBlank @field:Size(max = 100) val questionId: String? = null,
    @field:NotBlank @field:Size(max = 255) val topic: String? = null,
    val ncjmmStep: String? = null,
    @field:NotNull val score: Int? = null,
    @field:NotNull @field:Min(1) @field:Max(100) val maxScore: Int? = null,
    @field:NotNull val answeredAt: String? = null,
    val category: String? = null
)

@RestController
@RequestMapping("/api/ngn/results")
class NgnResultController(private val ngnResultService: NgnResultService) {

    @PostMapping
    fun saveResult(
        @Valid @RequestBody body: NgnResultRequest,
        request: HttpServletRequest
    ): ResponseEntity<Void> {
        val userId = extractUserId(request)
        val score = body.score!!
        val maxScore = body.maxScore!!
        if (score !in 0..maxScore) throw ValidationException("score must be between 0 and maxScore")
        val answeredAt = runCatching { Instant.parse(body.answeredAt!!) }
            .getOrElse { throw ValidationException("answeredAt must be an ISO instant") }

        ngnResultService.record(
            userId, body.caseId!!, body.questionId!!, body.topic!!, body.ncjmmStep, score, maxScore, answeredAt,
            category = body.category
        )
        return ResponseEntity.noContent().build()
    }
}
