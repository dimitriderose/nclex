package com.nclex.exam

import com.nclex.model.GeneratedQuestion
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

class AnswerGradingTest {

    private fun question(type: String, correctAnswer: Map<String, Any>) = GeneratedQuestion(
        topic = "Topic", questionType = type, difficulty = "medium", stem = "Stem",
        correctAnswer = correctAnswer, rationale = "Because", contentHash = "hash"
    )

    private fun options(type: String, vararg correct: String) =
        question(type, mapOf("correctOptionIds" to correct.toList()))

    private fun dosage(answer: Double, tolerance: Double? = null) = question(
        "dosage",
        mapOf(
            "correctOptionIds" to emptyList<String>(),
            "calculation" to listOfNotNull(tolerance?.let { "tolerance" to it }).toMap() +
                ("correctAnswer" to answer)
        )
    )

    private fun GeneratedQuestion.grade(vararg selected: String) = gradeAnswer(this, selected.toList())

    @Test
    fun `mc takes exactly one id, among the correct ones`() {
        val question = options("mc", "a")

        assertThat(question.grade("a")).isTrue()
        assertThat(question.grade("b")).isFalse()
        assertThat(question.grade("a", "b")).isFalse()
        assertThat(question.grade("a", "a")).isFalse()
    }

    @Test
    fun `sata takes the whole set, in any order, and no more`() {
        val question = options("sata", "a", "c")

        assertThat(question.grade("c", "a")).isTrue()
        assertThat(question.grade("a")).isFalse()
        assertThat(question.grade("a", "b")).isFalse()
        assertThat(question.grade("a", "b", "c")).isFalse()
    }

    @Test
    fun `dosage is right within the tolerance, edges included`() {
        val question = dosage(10.0, 0.2)

        for (right in listOf("10", " 10.0 ", "9.8", "10.2", "102e-1")) {
            assertThat(question.grade(right)).describedAs(right).isTrue()
        }
        for (wrong in listOf("9.79", "10.21", "100")) {
            assertThat(question.grade(wrong)).describedAs(wrong).isFalse()
        }
    }

    @Test
    fun `a missing or zero tolerance means a tenth`() {
        for (question in listOf(dosage(3.0), dosage(3.0, 0.0))) {
            assertThat(question.grade("3.1")).isTrue()
            assertThat(question.grade("2.9")).isTrue()
            assertThat(question.grade("3.11")).isFalse()
        }
    }

    @Test
    fun `no tolerance accepts a dose more than 5 percent off`() {
        for (question in listOf(dosage(0.3), dosage(0.3, 0.2))) {
            assertThat(question.grade("0.31")).isTrue()
            assertThat(question.grade("0.4")).isFalse()
            assertThat(question.grade("0.2")).isFalse()
        }
    }

    @Test
    fun `anything but one positive finite number is wrong, not an error`() {
        val question = dosage(0.05)

        for (typed in listOf("0", "-0.01", "abc", "", "0.05mL", "0.05d", "0,05", "NaN", "Infinity", "1e999999")) {
            assertThat(question.grade(typed)).describedAs(typed).isFalse()
        }
        assertThat(question.grade("0.05", "0.05")).isFalse()
        assertThat(options("dosage", "a").grade("1")).isFalse()
    }
}
