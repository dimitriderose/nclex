package com.nclex.scheduled

import com.nclex.audit.AuditLogger
import com.nclex.model.GeneratedQuestion
import com.nclex.question.AnswerCheckResult
import com.nclex.question.QuestionGenerationService
import com.nclex.repository.GeneratedQuestionRepository
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import io.mockk.verify
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

class BankAnswerCheckJobTest {

    private val repository: GeneratedQuestionRepository = mockk(relaxed = true)
    private val generationService: QuestionGenerationService = mockk()
    private val auditLogger: AuditLogger = mockk(relaxed = true)

    private fun job(apiKey: String = "key", batchSize: Int = 20) =
        BankAnswerCheckJob(repository, generationService, auditLogger, apiKey, batchSize)

    private fun row(stem: String = "Stem", attempts: Int = 0) = GeneratedQuestion(
        topic = "Pharmacology", questionType = "mc", difficulty = "medium", stem = stem,
        options = listOf(mapOf("id" to "A", "text" to "A", "isCorrect" to true)),
        correctAnswer = mapOf("correctOptionIds" to listOf("A")), rationale = "R",
        contentHash = stem, answerCheckAttempts = attempts
    )

    private fun queue(vararg rows: GeneratedQuestion) {
        every { repository.findAwaitingAnswerCheck(5, 20) } returns rows.toList()
    }

    private fun verdicts(vararg results: AnswerCheckResult) {
        every { generationService.checkAnswer(any()) } returnsMany results.toList()
    }

    @Test
    fun `does nothing without an API key or with a batch size of 0`() {
        job(apiKey = "").checkUncheckedQuestions()
        job(batchSize = 0).checkUncheckedQuestions()

        verify(exactly = 0) { repository.findAwaitingAnswerCheck(any(), any()) }
    }

    @Test
    fun `an empty queue asks nothing`() {
        queue()

        job().checkUncheckedQuestions()

        verify(exactly = 0) { generationService.checkAnswer(any()) }
    }

    @Test
    fun `marks passed and failed rows and audits the rejection`() {
        val good = row("good")
        val bad = row("x".repeat(600))
        queue(good, bad)
        verdicts(AnswerCheckResult.Passed, AnswerCheckResult.Failed("wrong key"))
        every { repository.markAnswerCheckFailed(bad.id, "wrong key", any()) } returns 1
        val metadata = slot<Map<String, Any>>()

        job().checkUncheckedQuestions()

        verify { repository.markAnswerCheckPassed(good.id, any()) }
        verify { repository.markAnswerCheckFailed(bad.id, "wrong key", any()) }
        verify { auditLogger.logSystemEvent("QUESTION_REJECTED", capture(metadata)) }
        assertThat(metadata.captured).containsEntry("questionId", bad.id.toString()).containsEntry("reason", "wrong key")
        assertThat(metadata.captured["stem"] as String).hasSize(500)
    }

    @Test
    fun `a rejection another server already recorded is not audited again`() {
        queue(row())
        verdicts(AnswerCheckResult.Failed("wrong key"))
        every { repository.markAnswerCheckFailed(any(), any(), any()) } returns 0

        job().checkUncheckedQuestions()

        verify(exactly = 0) { auditLogger.logSystemEvent(any(), any()) }
    }

    @Test
    fun `an unusable reply counts an attempt and carries on`() {
        val odd = row("odd", attempts = 4)
        val good = row("good")
        queue(odd, good)
        verdicts(AnswerCheckResult.Unavailable("garbled", replied = true), AnswerCheckResult.Passed)

        job().checkUncheckedQuestions()

        verify { repository.countAnswerCheckAttempt(odd.id) }
        verify { repository.markAnswerCheckPassed(good.id, any()) }
    }

    @Test
    fun `a failed call stops the run without counting an attempt`() {
        queue(row("first"), row("second"))
        verdicts(AnswerCheckResult.Unavailable("429", replied = false))

        job().checkUncheckedQuestions()

        verify(exactly = 1) { generationService.checkAnswer(any()) }
        verify(exactly = 0) { repository.countAnswerCheckAttempt(any()) }
        verify(exactly = 0) { repository.markAnswerCheckPassed(any(), any()) }
    }

    @Test
    fun `a row that cannot be read counts an attempt instead of blocking the queue`() {
        val broken = row("broken").copy(correctAnswer = mapOf("calculation" to mapOf("formula" to 1)))
        queue(broken)

        job().checkUncheckedQuestions()

        verify { repository.countAnswerCheckAttempt(broken.id) }
    }
}
