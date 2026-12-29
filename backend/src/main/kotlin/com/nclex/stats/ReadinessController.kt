package com.nclex.stats

import com.nclex.model.ReadinessSnapshot
import com.nclex.repository.ReadinessSnapshotRepository
import com.nclex.repository.UserStatsRepository
import org.springframework.http.ResponseEntity
import org.springframework.security.core.annotation.AuthenticationPrincipal
import org.springframework.web.bind.annotation.*
import java.time.LocalDate
import java.util.UUID

/** Older rows were saved before scores were locked; they stay stored but are not shown. */
private fun List<ReadinessSnapshot>.unlocked(): List<ReadinessSnapshot> =
    filter { ReadinessScoreService.unlockProgress(it.topicBreakdown) == null }

@RestController
@RequestMapping("/api/readiness")
class ReadinessController(
    private val readinessUpdater: ReadinessUpdater,
    private val userStatsRepository: UserStatsRepository,
    private val readinessSnapshotRepository: ReadinessSnapshotRepository
) {
    /**
     * GET /api/readiness
     * Calculate current readiness score for the authenticated user.
     */
    @GetMapping
    fun getCurrentReadiness(
        @AuthenticationPrincipal userId: UUID
    ): ResponseEntity<Any> {
        val stats = userStatsRepository.findByUserId(userId)
            ?: return locked(ReadinessScoreService.ReadinessUnlock(questionsAnswered = 0, topicsCovered = 0))

        val result = readinessUpdater.refresh(stats)
        return result.unlock?.let { locked(it) } ?: ResponseEntity.ok(result)
    }

    private fun locked(unlock: ReadinessScoreService.ReadinessUnlock): ResponseEntity<Any> =
        ResponseEntity.ok(mapOf(
            "message" to "Answer ${unlock.questionsNeeded} questions across ${unlock.topicsNeeded} topics " +
                "to unlock your Readiness Score.",
            "unlock" to unlock
        ))

    /**
     * GET /api/readiness/history?from=2026-01-01&to=2026-03-31
     * Get historical readiness snapshots for the authenticated user.
     */
    @GetMapping("/history")
    fun getReadinessHistory(
        @AuthenticationPrincipal userId: UUID,
        @RequestParam(required = false) from: LocalDate?,
        @RequestParam(required = false) to: LocalDate?
    ): ResponseEntity<Any> {
        val fromDate = from ?: LocalDate.now().minusDays(30)
        val toDate = to ?: LocalDate.now()

        val snapshots = readinessSnapshotRepository
            .findByUserIdAndSnapshotDateBetweenOrderBySnapshotDateAsc(userId, fromDate, toDate)
            .unlocked()

        return ResponseEntity.ok(mapOf(
            "snapshots" to snapshots,
            "from" to fromDate,
            "to" to toDate,
            "count" to snapshots.size
        ))
    }
}
