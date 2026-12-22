package com.nclex.studyplan

import com.nclex.config.extractUserId
import com.nclex.exception.ValidationException
import jakarta.servlet.http.HttpServletRequest
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*
import java.time.LocalDate
import java.time.ZoneId

data class StudyPreferencesRequest(
    /** ISO date, or null to clear it. */
    val examDate: String? = null,
    val dailyStudyMinutes: Int? = null
)

/**
 * timeZone is the student's IANA zone (e.g. America/New_York). It decides which day "today" is,
 * for both the exam countdown and the questions already answered today.
 */
@RestController
@RequestMapping("/api/study-plan")
class StudyPlanController(private val studyPlanService: StudyPlanService) {

    @GetMapping
    fun getPlan(
        @RequestParam(defaultValue = "UTC") timeZone: String,
        request: HttpServletRequest
    ): ResponseEntity<StudyPlan> =
        ResponseEntity.ok(studyPlanService.getPlan(extractUserId(request), parseZone(timeZone)))

    /** Saves the preferences and returns the plan rebuilt with them. */
    @PutMapping("/preferences")
    fun updatePreferences(
        @RequestBody body: StudyPreferencesRequest,
        @RequestParam(defaultValue = "UTC") timeZone: String,
        request: HttpServletRequest
    ): ResponseEntity<StudyPlan> {
        val userId = extractUserId(request)
        val minutes = body.dailyStudyMinutes ?: throw ValidationException("dailyStudyMinutes is required")
        return ResponseEntity.ok(
            studyPlanService.updatePreferences(userId, body.examDate?.let(::parseDate), minutes, parseZone(timeZone))
        )
    }

    private fun parseDate(value: String): LocalDate =
        runCatching { LocalDate.parse(value) }.getOrElse { throw ValidationException("Exam date must be a valid date") }

    private fun parseZone(value: String): ZoneId =
        runCatching { ZoneId.of(value) }.getOrElse { throw ValidationException("Unknown time zone") }
}
