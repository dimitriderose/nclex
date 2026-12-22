package com.nclex.scheduled

import com.nclex.audit.AuditLogger
import com.nclex.model.GeneratedQuestion
import com.nclex.question.AnswerCheckResult
import com.nclex.question.QuestionGenerationService
import com.nclex.question.rejectionMetadata
import com.nclex.question.toResponse
import com.nclex.repository.GeneratedQuestionRepository
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component
import java.time.Instant

/** Checks the answers of bank questions that were saved without a check. */
@Component
class BankAnswerCheckJob(
    private val generatedQuestionRepository: GeneratedQuestionRepository,
    private val questionGenerationService: QuestionGenerationService,
    private val auditLogger: AuditLogger,
    @Value("\${nclex.claude.api-key:}") private val apiKey: String,
    @Value("\${nclex.answer-check.batch-size:20}") private val batchSize: Int
) {
    private val logger = LoggerFactory.getLogger(javaClass)

    @Scheduled(
        fixedDelayString = "\${nclex.answer-check.interval-ms:60000}",
        initialDelayString = "\${nclex.answer-check.interval-ms:60000}"
    )
    fun checkUncheckedQuestions() {
        if (batchSize <= 0 || apiKey.isBlank()) return
        val rows = generatedQuestionRepository.findAwaitingAnswerCheck(MAX_ATTEMPTS, batchSize)
        if (rows.isEmpty()) return

        var passed = 0
        var failed = 0
        var unusable = 0
        var stoppedBy: String? = null
        for (row in rows) {
            when (val result = check(row)) {
                is AnswerCheckResult.Passed -> {
                    generatedQuestionRepository.markAnswerCheckPassed(row.id, Instant.now())
                    passed++
                }
                is AnswerCheckResult.Failed -> {
                    reject(row, result.reason)
                    failed++
                }
                is AnswerCheckResult.Unavailable -> {
                    // Claude is down or rate-limiting: try again next run.
                    if (!result.replied) {
                        stoppedBy = result.reason
                        break
                    }
                    countAttempt(row, result.reason)
                    unusable++
                }
            }
        }

        logger.info(
            "event=ANSWER_CHECK_RUN passed={} failed={} unusable={} stoppedBy={}",
            passed, failed, unusable, stoppedBy ?: "none"
        )
    }

    private fun check(row: GeneratedQuestion): AnswerCheckResult =
        // checkAnswer handles Claude's failures, so anything thrown here is the row's own data.
        runCatching { questionGenerationService.checkAnswer(row.toResponse()) }
            .getOrElse { AnswerCheckResult.Unavailable(it.toString(), replied = true) }

    private fun reject(row: GeneratedQuestion, reason: String) {
        // 0 when another server got there first.
        if (generatedQuestionRepository.markAnswerCheckFailed(row.id, reason, Instant.now()) == 0) return
        auditLogger.logSystemEvent(
            "QUESTION_REJECTED",
            mapOf("questionId" to row.id.toString()) + rejectionMetadata(row.toResponse(), reason)
        )
    }

    private fun countAttempt(row: GeneratedQuestion, reason: String) {
        generatedQuestionRepository.countAnswerCheckAttempt(row.id)
        if (row.answerCheckAttempts + 1 >= MAX_ATTEMPTS) {
            logger.warn(
                "Giving up on answer check for question {} after {} attempts; it will not be served: {}",
                row.id, MAX_ATTEMPTS, reason
            )
        }
    }

    private companion object {
        const val MAX_ATTEMPTS = 5
    }
}
