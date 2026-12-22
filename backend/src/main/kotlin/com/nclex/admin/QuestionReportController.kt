package com.nclex.admin

import com.fasterxml.jackson.annotation.JsonIgnore
import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.nclex.model.QuestionReport
import com.nclex.repository.QuestionReportRepository
import jakarta.validation.Valid
import jakarta.validation.constraints.AssertTrue
import jakarta.validation.constraints.NotBlank
import jakarta.validation.constraints.NotNull
import jakarta.validation.constraints.Pattern
import jakarta.validation.constraints.Size
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*
import java.security.Principal
import java.util.UUID

/**
 * Public endpoint for users to submit question reports.
 * Report review is handled in AdminController.
 */
@RestController
@RequestMapping("/api/reports")
class QuestionReportController(
    private val questionReportRepository: QuestionReportRepository
) {

    @PostMapping
    fun submitReport(
        @Valid @RequestBody body: SubmitReportRequest,
        principal: Principal
    ): ResponseEntity<QuestionReport> {
        val userId = UUID.fromString(principal.name)
        val userNotes = body.userNotes?.trim()?.ifEmpty { null }

        // The client retries on a 5xx or a lost response, possibly after the first attempt was saved.
        val duplicate = questionReportRepository.findPendingDuplicate(
            userId, body.reportReason!!, userNotes, jsonMapper.writeValueAsString(body.questionData!!)
        )
        if (duplicate != null) return ResponseEntity.ok(duplicate)

        val report = QuestionReport(
            userId = userId,
            questionTopic = body.questionTopic!!,
            questionData = body.questionData,
            reportReason = body.reportReason,
            userNotes = userNotes
        )
        val saved = questionReportRepository.save(report)
        return ResponseEntity.ok(saved)
    }

    @GetMapping
    fun myReports(principal: Principal): ResponseEntity<List<QuestionReport>> {
        val reports = questionReportRepository.findByUserId(UUID.fromString(principal.name))
        return ResponseEntity.ok(reports)
    }
}

private const val MAX_QUESTION_DATA_LENGTH = 100_000

private val jsonMapper = jacksonObjectMapper()

private const val REPORT_REASONS =
    "Clinically incorrect answer|Wrong rationale|Outdated information|Confusing / poorly worded|Other"

// Required fields are nullable so that a missing or null value fails validation (400)
// instead of failing deserialization, which the exception handler reports as a 500.
data class SubmitReportRequest(
    @field:NotBlank(message = "questionTopic is required")
    @field:Size(max = 255, message = "questionTopic must be at most 255 characters")
    val questionTopic: String?,
    val questionData: Map<String, Any>?,
    @field:NotNull(message = "reportReason is required")
    @field:Pattern(regexp = REPORT_REASONS, message = "reportReason is not a recognised reason")
    val reportReason: String?,
    @field:Size(max = 500, message = "userNotes must be at most 500 characters")
    val userNotes: String? = null
) {
    @get:JsonIgnore
    @get:AssertTrue(message = "questionData.stem is required")
    val isStemPresent: Boolean
        get() = !(questionData?.get("stem") as? String).isNullOrBlank()

    @get:JsonIgnore
    @get:AssertTrue(message = "questionData must be at most $MAX_QUESTION_DATA_LENGTH characters of JSON")
    val isQuestionDataWithinLimit: Boolean
        get() = questionData == null || jsonMapper.writeValueAsString(questionData).length <= MAX_QUESTION_DATA_LENGTH

    @get:JsonIgnore
    @get:AssertTrue(message = "userNotes is required when reportReason is Other")
    val isNotesPresentForOther: Boolean
        get() = reportReason != "Other" || !userNotes.isNullOrBlank()
}
