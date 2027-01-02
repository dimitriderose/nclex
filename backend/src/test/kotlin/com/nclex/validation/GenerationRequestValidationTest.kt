package com.nclex.validation

import com.nclex.audit.AuditLogger
import com.nclex.exception.GlobalExceptionHandler
import com.nclex.ngn.NGNCaseStudyController
import com.nclex.ngn.NGNCaseStudyService
import com.nclex.ngn.NGN_QUESTION_TYPES
import com.nclex.question.QuestionBankService
import com.nclex.question.QuestionGenerationController
import com.nclex.question.QuestionGenerationService
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.MethodSource
import org.hamcrest.Matchers.containsString
import org.springframework.http.MediaType
import org.springframework.mock.web.MockHttpServletRequest
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.post
import org.springframework.test.web.servlet.setup.MockMvcBuilders
import java.util.UUID

/** Posts real JSON through binding, validation and the exception handler. */
class GenerationRequestValidationTest {

    private val questionBankService: QuestionBankService = mockk()
    private val ngnService: NGNCaseStudyService = mockk()

    private val mockMvc: MockMvc = MockMvcBuilders
        .standaloneSetup(
            QuestionGenerationController(questionBankService, mockk(), mockk(), mockk(), mockk()),
            NGNCaseStudyController(ngnService)
        )
        .setControllerAdvice(GlobalExceptionHandler(mockk<AuditLogger>(relaxed = true), mockk(relaxed = true), MockHttpServletRequest()))
        .build()

    private fun send(path: String, json: String) = mockMvc.post(path) {
        contentType = MediaType.APPLICATION_JSON
        content = json
        requestAttr("userId", UUID.randomUUID())
    }

    @ParameterizedTest
    @MethodSource("rejected")
    fun `bad values get a 400 and reach no service`(path: String, json: String, expectedMessage: String) {
        send(path, json).andExpect {
            status { isBadRequest() }
            jsonPath("$.error") { value("ValidationException") }
            jsonPath("$.message") { value(containsString(expectedMessage)) }
        }

        verify(exactly = 0) { questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any()) }
        verify(exactly = 0) { ngnService.generateCaseStudy(any(), any(), any(), any()) }
    }

    @ParameterizedTest
    @MethodSource("acceptedBatch")
    fun `batch requests the frontend sends are accepted`(json: String) {
        every { questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any()) } returns emptyList()

        send(BATCH, json).andExpect { status { isOk() } }
    }

    @ParameterizedTest
    @MethodSource("acceptedSingle")
    fun `single requests the frontend sends pass validation`(json: String) {
        every { questionBankService.getQuestions(any(), any(), any(), any(), any(), any(), any()) } returns emptyList()

        every { questionBankService.findRepeatQuestion(any(), any(), any(), any(), any()) } returns null

        // An empty bank result is a 502, which is only reached once validation has passed.
        send(SINGLE, json).andExpect { status { isBadGateway() } }
    }

    @ParameterizedTest
    @MethodSource("acceptedNgn")
    fun `NGN requests are accepted`(json: String) {
        every { ngnService.generateCaseStudy(any(), any(), any(), any()) } returns mockk(relaxed = true)

        send(NGN, json).andExpect { status { isOk() } }
    }

    companion object {
        private const val SINGLE = "/api/questions/generate"
        private const val BATCH = "/api/questions/generate/batch"
        private const val NGN = "/api/ngn/generate"

        private val longTopic = "a".repeat(256)
        private val maxTopic = "a".repeat(255)

        @JvmStatic
        fun rejected() = listOf(
            arrayOf(SINGLE, """{"topic":"Cardiac","questionType":"essay"}""", "questionType must be one of"),
            arrayOf(SINGLE, """{"topic":"Cardiac","questionType":""}""", "questionType must be one of"),
            arrayOf(SINGLE, """{"topic":"  "}""", "topic:"),
            arrayOf(SINGLE, """{"topic":"$longTopic"}""", "topic must be at most 255"),
            arrayOf(SINGLE, """{"topic":"Cardiac","difficulty":"extreme"}""", "difficulty must be"),
            arrayOf(BATCH, """{"topics":[]}""", "At least one topic"),
            arrayOf(BATCH, """{"topics":["Cardiac","  "]}""", "each topic must be"),
            arrayOf(BATCH, """{"topics":[""]}""", "each topic must be"),
            arrayOf(BATCH, """{"topics":[null]}""", "each topic must be"),
            arrayOf(BATCH, """{"topics":["Cardiac","$longTopic"]}""", "each topic must be"),
            arrayOf(BATCH, """{"topics":["Cardiac"],"questionTypes":[]}""", "At least one questionType"),
            arrayOf(BATCH, """{"topics":["Cardiac"],"questionTypes":["mc","essay"]}""", "questionType must be one of"),
            arrayOf(BATCH, """{"topics":["Cardiac"],"questionTypes":[null]}""", "questionType must be one of"),
            arrayOf(SINGLE, """{"topic":"Cardiac","excludeIds":${ids(501)}}""", "excludeIds must have at most 500"),
            arrayOf(BATCH, """{"topics":["Cardiac"],"excludeIds":${ids(501)}}""", "excludeIds must have at most 500"),
            arrayOf(NGN, """{"topic":" "}""", "topic:"),
            arrayOf(NGN, """{"topic":"$longTopic"}""", "topic must be at most 255"),
            arrayOf(NGN, """{"topic":"Sepsis","difficulty":"extreme"}""", "difficulty must be"),
            arrayOf(NGN, """{"topic":"Sepsis","questionTypes":["bow_tie","essay"]}""", "known NGN question type"),
            arrayOf(NGN, """{"topic":"Sepsis","questionTypes":[null]}""", "known NGN question type"),
            arrayOf(NGN, """{"topic":"Sepsis","questionTypes":[]}""", "1 to 20 entries"),
            arrayOf(NGN, """{"topic":"Sepsis","questionTypes":[${List(21) { "\"trend\"" }.joinToString()}]}""", "1 to 20 entries")
        )

        private fun ids(count: Int) = List(count) { "\"${UUID.randomUUID()}\"" }.joinToString(",", "[", "]")

        private val excludeVariants get() = listOf("null", "[]", "[null]", ids(1), ids(500))

        // PracticePage and offline-bank, via question-service.ts.
        @JvmStatic
        fun acceptedSingle() = QuestionGenerationService.QUESTION_TYPES.map {
            """{"topic":"Pharmacological Therapies","questionType":"$it","difficulty":"medium"}"""
        } + """{"topic":"$maxTopic"}""" + excludeVariants.map { """{"topic":"Cardiac","excludeIds":$it}""" }

        @JvmStatic
        fun acceptedBatch() = QuestionGenerationService.QUESTION_TYPES.map {
            """{"topics":["Management of Care"],"count":5,"questionTypes":["$it"],"difficulty":"medium"}"""
        } + """{"topics":["$maxTopic"]}""" + excludeVariants.map { """{"topics":["Cardiac"],"excludeIds":$it}""" }

        // NGNCasePage sends only the topic.
        @JvmStatic
        fun acceptedNgn() = listOf(
            "Heart Failure", "Diabetic Ketoacidosis", "Pneumonia", "Stroke",
            "Sepsis", "Postoperative Care", "Maternal Health", "Pediatric Assessment", maxTopic
        ).map { """{"topic":"$it"}""" } + listOf("easy", "medium", "hard").map {
            """{"topic":"Sepsis","difficulty":"$it"}"""
        } + NGN_QUESTION_TYPES.map { """{"topic":"Sepsis","questionTypes":["${it.type}"]}""" } +
            """{"topic":"Sepsis","difficulty":null,"questionTypes":null}"""
    }
}
