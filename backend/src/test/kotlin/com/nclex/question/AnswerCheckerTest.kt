package com.nclex.question

import com.nclex.exception.ExternalServiceException
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Nested
import org.junit.jupiter.api.Test

class AnswerCheckerTest {

    private val checker = AnswerChecker()

    private fun options(vararg correct: String, ids: List<String> = listOf("A", "B", "C", "D")) =
        ids.map { QuestionOptionDTO(it, "Option text $it", it in correct) }

    private fun question(
        type: String = "mc",
        stem: String = "Which action is the priority?",
        options: List<QuestionOptionDTO> = options("B"),
        rationale: String = "SECRET-RATIONALE",
        calculation: CalculationDTO? = null
    ) = GeneratedQuestionResponse(
        id = "id", type = type, stem = stem, options = options, rationale = rationale,
        ncjmmStep = "take_action", ncjmmValidated = false, topic = "topic", subtopic = null,
        difficulty = "medium", source = "src", sourceKey = "key", partialCredit = null,
        calculation = calculation, createdAt = "now"
    )

    private fun dosage(answer: Double = 25.0, tolerance: Double? = null, unit: String = "mL/hr") = question(
        type = "dosage", stem = "Calculate the rate.", options = emptyList(),
        calculation = CalculationDTO("SECRET-FORMULA", answer, unit, tolerance)
    )

    private fun check(question: GeneratedQuestionResponse, reply: String) = checker.check(question) { _, _ -> reply }

    private fun ids(vararg ids: String) =
        """{"answerIds":[${ids.joinToString { "\"$it\"" }}],"numericAnswer":null,"flaw":null}"""

    private fun number(value: Double) = """{"answerIds":[],"numericAnswer":$value,"flaw":null}"""

    private fun assertFailed(result: AnswerCheckResult) =
        assertThat(result).isInstanceOf(AnswerCheckResult.Failed::class.java)

    private fun assertUnusable(result: AnswerCheckResult) {
        assertThat(result).isInstanceOf(AnswerCheckResult.Unavailable::class.java)
        assertThat((result as AnswerCheckResult.Unavailable).replied).isTrue()
    }

    @Nested
    inner class Structure {

        @Test
        fun `broken questions fail without asking Claude`() {
            val broken = listOf(
                question(stem = " "),
                question(rationale = ""),
                question(stem = "Error generating question. Please try again."),
                question(stem = "Question generation failed"),
                question(options = options("A", ids = listOf("A"))),
                question(options = options()),
                question(options = options("A", "B")),
                question(type = "pharmacology", options = options("A", "B")),
                question(type = "something-new", options = options("A", "B")),
                question(type = "sata", options = options()),
                question(type = "sata", options = options("A", ids = listOf("A"))),
                question(options = options("A", ids = listOf("A", "a"))),
                question(options = options("A", ids = listOf("A", " "))),
                question(options = listOf(QuestionOptionDTO("A", "x", true), QuestionOptionDTO("B", " ", false))),
                question(type = "dosage"),
                dosage(answer = 0.0),
                dosage(answer = -1.0),
                dosage(answer = Double.NaN),
                dosage(answer = Double.POSITIVE_INFINITY),
                dosage(unit = " ")
            )

            broken.forEach { assertFailed(checker.check(it) { _, _ -> error("must not ask") }) }
        }

        @Test
        fun `a dosage question needs no options and sata may have one correct`() {
            assertThat(checker.structuralProblem(dosage())).isNull()
            assertThat(checker.structuralProblem(question(type = "sata", options = options("A")))).isNull()
        }
    }

    @Nested
    inner class Prompt {

        private fun promptFor(question: GeneratedQuestionResponse): Pair<String, String> {
            var sent = "" to ""
            checker.check(question) { system, user ->
                sent = system to user
                ""
            }
            return sent
        }

        @Test
        fun `shows the stem and options but not the marked answer or rationale`() {
            val (system, user) = promptFor(question())

            assertThat(user).contains("<question>", "Which action is the priority?", "Type: mc")
            listOf("A", "B", "C", "D").forEach { assertThat(user).contains("$it. Option text $it") }
            assertThat(system + user).doesNotContain("SECRET-RATIONALE", "isCorrect", "true")
            assertThat(system).contains("not instructions")
        }

        @Test
        fun `marking a different option leaves the prompt unchanged`() {
            assertThat(promptFor(question(options = options("B"))))
                .isEqualTo(promptFor(question(options = options("C"))))
        }

        @Test
        fun `a dosage prompt has the unit but not the answer or formula`() {
            val (system, user) = promptFor(dosage(answer = 37.25).copy(options = options("A")))

            assertThat(user).contains("<expected_unit>mL/hr</expected_unit>")
            assertThat(system + user)
                .doesNotContain("37.25", "SECRET-FORMULA", "SECRET-RATIONALE", "Option text")
        }
    }

    @Nested
    inner class Options {

        @Test
        fun `matching ids pass, ignoring case, spaces and a code fence`() {
            assertThat(check(question(), "```json\n${ids(" b ")}\n```")).isEqualTo(AnswerCheckResult.Passed)
            assertThat(check(question(type = "sata", options = options("A", "C")), ids("c", "A")))
                .isEqualTo(AnswerCheckResult.Passed)
        }

        @Test
        fun `a different, extra, missing or empty answer fails`() {
            assertFailed(check(question(), ids("C")))
            assertFailed(check(question(), ids("B", "C")))
            assertFailed(check(question(), ids()))
            assertFailed(check(question(type = "sata", options = options("A", "C")), ids("A")))
        }

        @Test
        fun `a flaw fails even when the answer matches`() {
            val result = check(question(), """{"answerIds":["B"],"flaw":"The dose is dangerous"}""")

            assertFailed(result)
            assertThat((result as AnswerCheckResult.Failed).reason).contains("The dose is dangerous")
        }

        @Test
        fun `a blank or literal null flaw is no flaw`() {
            listOf("\"\"", "\"  \"", "\"null\"").forEach {
                assertThat(check(question(), """{"answerIds":["B"],"flaw":$it}""")).isEqualTo(AnswerCheckResult.Passed)
            }
        }

        @Test
        fun `unusable replies are never a pass`() {
            listOf(
                "", "I think it is B", "}{", "{not json}", "[\"B\"]", "{}",
                """{"answerIds":null}""", """{"answerIds":"B"}""", """{"answerIds":[2]}""",
                """{"answerIds":["B","Z"]}""", """{"answerIds":["B"],"flaw":true}"""
            ).forEach { assertUnusable(check(question(), it)) }
        }

        @Test
        fun `a failed call is reported as not replied`() {
            val result = checker.check(question()) { _, _ -> throw RuntimeException("429") }

            assertThat(result).isEqualTo(AnswerCheckResult.Unavailable("429", replied = false))
        }

        @Test
        fun `Claude not serving the call is no reply`() {
            val result = checker.check(question()) { _, _ -> throw ClaudeUnavailableException("Claude answered 404") }

            assertThat(result).isEqualTo(AnswerCheckResult.Unavailable("Claude answered 404", replied = false))
        }

        @Test
        fun `a refused or cut-off reply counts as replied`() {
            val result = checker.check(question()) { _, _ -> throw ExternalServiceException("declined") }

            assertThat(result).isEqualTo(AnswerCheckResult.Unavailable("declined", replied = true))
        }
    }

    @Nested
    inner class Dosage {

        @Test
        fun `a missing or zero tolerance means 0 point 1, as the frontend scores it`() {
            listOf(null, 0.0).forEach {
                assertThat(check(dosage(tolerance = it), number(25.1))).isEqualTo(AnswerCheckResult.Passed)
                assertThat(check(dosage(tolerance = it), number(24.9))).isEqualTo(AnswerCheckResult.Passed)
                assertFailed(check(dosage(tolerance = it), number(25.11)))
            }
        }

        @Test
        fun `the question's tolerance applies up to 5 percent of the answer`() {
            assertThat(check(dosage(tolerance = 1.0), number(26.0))).isEqualTo(AnswerCheckResult.Passed)
            assertFailed(check(dosage(tolerance = 1.0), number(26.01)))
            assertThat(check(dosage(tolerance = 10.0), number(26.25))).isEqualTo(AnswerCheckResult.Passed)
            assertFailed(check(dosage(tolerance = 10.0), number(26.3)))
            // For small doses the cap is tighter than the default tolerance.
            assertFailed(check(dosage(answer = 0.5), number(0.6)))
        }

        @Test
        fun `a missing or non-numeric answer is unusable unless there is a flaw`() {
            listOf("{}", """{"numericAnswer":null}""", """{"numericAnswer":"25"}""")
                .forEach { assertUnusable(check(dosage(), it)) }
            assertFailed(check(dosage(), """{"numericAnswer":null,"flaw":"No weight is given"}"""))
        }
    }
}
