package com.nclex.ngn

import com.nclex.model.NgnResult
import com.nclex.question.QuestionGenerationService
import com.nclex.repository.NgnResultRepository
import com.nclex.repository.UserStatsRepository
import com.nclex.stats.ReadinessScoreService
import com.nclex.stats.ReadinessUpdater
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.util.UUID

@Service
class NgnResultService(
    private val ngnResultRepository: NgnResultRepository,
    private val userStatsRepository: UserStatsRepository,
    private val readinessUpdater: ReadinessUpdater
) {
    /**
     * Only the first result for a question of a case is kept: a copy that is sent again changes
     * nothing, and nor does repeating a built-in case, whose answers would be from memory.
     */
    @Transactional
    fun record(
        userId: UUID,
        caseId: String,
        questionId: String,
        topic: String,
        ncjmmStep: String?,
        score: Int,
        maxScore: Int,
        answeredAt: Instant,
        now: Instant = Instant.now(),
        category: String? = null
    ) {
        // Held until commit, so a copy sent at the same time waits and then sees this one.
        userStatsRepository.findByUserIdForUpdate(userId)
        if (ngnResultRepository.existsByUserIdAndCaseIdAndQuestionId(userId, caseId, questionId)) return

        ngnResultRepository.save(
            NgnResult(
                userId = userId,
                caseId = caseId,
                questionId = questionId,
                topic = topic,
                ncjmmStep = ncjmmStep?.let(::stepOrNull),
                score = score,
                maxScore = maxScore,
                answeredAt = minOf(answeredAt, now),
                // Dropped rather than refused: the result matters more than where it is filed.
                category = category?.takeIf { it in ReadinessScoreService.NCLEX_WEIGHTS }
            )
        )
        readinessUpdater.recordExam(userId)
    }

    /** "Recognize Cues" is stored as recognize_cues; anything that is not a step is dropped. */
    private fun stepOrNull(step: String): String? =
        step.trim().lowercase().replace(' ', '_').takeIf { it in QuestionGenerationService.NCJMM_STEPS }
}
