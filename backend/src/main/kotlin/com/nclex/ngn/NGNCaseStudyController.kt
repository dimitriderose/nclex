package com.nclex.ngn

import com.nclex.question.DIFFICULTY_MESSAGE
import com.nclex.question.DIFFICULTY_PATTERN
import com.nclex.question.TOPIC_LENGTH_MESSAGE
import com.nclex.question.TOPIC_MAX_LENGTH
import com.nclex.stats.caseTopicName
import jakarta.servlet.http.HttpServletRequest
import jakarta.validation.Valid
import jakarta.validation.constraints.AssertTrue
import jakarta.validation.constraints.NotBlank
import jakarta.validation.constraints.Pattern
import jakarta.validation.constraints.Size
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*

@RestController
@RequestMapping("/api/ngn")
class NGNCaseStudyController(
    private val ngnCaseStudyService: NGNCaseStudyService
) {
    @PostMapping("/generate")
    fun generateCaseStudy(
        @Valid @RequestBody body: GenerateCaseRequest,
        request: HttpServletRequest
    ): ResponseEntity<CaseStudyResponse> {
        val userId = request.getAttribute("userId")?.toString()
            ?: throw IllegalStateException("Missing userId")
        val caseStudy = ngnCaseStudyService.generateCaseStudy(
            topic = body.topic,
            questionTypes = body.questionTypes ?: listOf("bow_tie", "matrix_multiple_choice"),
            difficulty = body.difficulty ?: "medium",
            userId = userId
        )
        return ResponseEntity.ok(caseStudy)
    }

    /** Costs no Claude call, so it is not rate limited. */
    @GetMapping("/built-in")
    fun getBuiltInCases(): ResponseEntity<List<CaseStudyResponse>> {
        return ResponseEntity.ok(ngnCaseStudyService.getBuiltInCases())
    }

    @GetMapping("/templates")
    fun getTemplates(): ResponseEntity<List<CaseTemplateInfo>> {
        return ResponseEntity.ok(ngnCaseStudyService.getAvailableTemplates())
    }

    @GetMapping("/types")
    fun getQuestionTypes(): ResponseEntity<List<NGNTypeInfo>> {
        return ResponseEntity.ok(NGN_QUESTION_TYPES)
    }
}

data class GenerateCaseRequest(
    @field:NotBlank
    @field:Size(max = TOPIC_MAX_LENGTH, message = TOPIC_LENGTH_MESSAGE)
    val topic: String,
    @field:Size(min = 1, max = 20, message = "questionTypes must have 1 to 20 entries")
    val questionTypes: List<String>? = null,
    @field:Pattern(regexp = DIFFICULTY_PATTERN, message = DIFFICULTY_MESSAGE)
    val difficulty: String? = "medium"
) {
    @get:AssertTrue(message = "each questionType must be a known NGN question type")
    val isEveryQuestionTypeKnown: Boolean
        get() = questionTypes.orEmpty().all { requested -> NGN_QUESTION_TYPES.any { it.type == requested } }
}

data class CaseStudyResponse(
    val id: String,
    val title: String,
    val scenario: String,
    val tabs: List<CaseTabDTO>,
    val questions: List<CaseQuestionDTO>,
    val topic: String,
    val source: String,
    val safetyValidated: Boolean,
    val createdAt: String,
    /** The NCLEX Client Needs category that results for this case count toward. */
    val category: String = caseTopicName(topic)
)

data class CaseTabDTO(
    val id: String,
    val label: String,
    val content: String,
    val type: String
)

data class CaseQuestionDTO(
    val id: String,
    val type: String,
    val prompt: String,
    val data: Map<String, Any>,
    val correctAnswer: Any?,
    val rationale: String,
    val ncjmmStep: String,
    val maxScore: Int
)

data class SafetyValidationResult(
    val safe: Boolean,
    val issues: List<String>,
    val confidence: Double,
    val recommendation: String
)

data class CaseTemplateInfo(
    val id: String,
    val title: String,
    val topic: String,
    val questionTypes: List<String>
)

data class NGNTypeInfo(
    val type: String,
    val label: String,
    val description: String
)

val NGN_QUESTION_TYPES = listOf(
    NGNTypeInfo("matrix_multiple_choice", "Matrix Multiple Choice", "Select one answer per row in a matrix"),
    NGNTypeInfo("matrix_multiple_response", "Matrix Multiple Response", "Select multiple answers per row in a matrix"),
    NGNTypeInfo("multiple_response_grouping", "Multiple Response Grouping", "Group items into categories"),
    NGNTypeInfo("cloze_drop_down", "Cloze Drop-Down", "Fill in blanks using drop-down menus"),
    NGNTypeInfo("enhanced_hot_spot", "Enhanced Hot Spot", "Click on relevant areas of an image or table"),
    NGNTypeInfo("bow_tie", "Bow-Tie", "Connect conditions, actions, and parameters"),
    NGNTypeInfo("trend", "Trend", "Identify trends in sequential data"),
    NGNTypeInfo("drag_and_drop_cloze", "Drag & Drop Cloze", "Drag items into blanks in text"),
    NGNTypeInfo("drag_and_drop_rationale", "Drag & Drop Rationale", "Drag rationale items to match actions"),
    NGNTypeInfo("drop_down_cloze", "Drop-Down Cloze", "Select from drop-down in sentence context"),
    NGNTypeInfo("drop_down_rationale", "Drop-Down Rationale", "Select rationale from drop-downs"),
    NGNTypeInfo("drop_down_table", "Drop-Down Table", "Complete a table using drop-down selections"),
    NGNTypeInfo("highlight_text", "Highlight Text", "Highlight relevant portions of text"),
    NGNTypeInfo("highlight_table", "Highlight Table", "Highlight relevant cells in a table")
)
