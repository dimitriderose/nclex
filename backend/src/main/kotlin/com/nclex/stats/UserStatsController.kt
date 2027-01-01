package com.nclex.stats

import com.nclex.audit.AuditLogger
import com.nclex.exception.NotFoundException
import com.nclex.exception.UnauthorizedException
import com.nclex.model.UserStats
import com.nclex.repository.UserStatsRepository
import jakarta.servlet.http.HttpServletRequest
import org.springframework.http.ResponseEntity
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.bind.annotation.*
import java.time.Instant
import java.util.UUID

/** Scores are worked out on the server, so a client that still sends them is ignored. */
data class UpdateStatsRequest(
    val history: List<Map<String, Any>>? = null,
    val streak: Int? = null
)

@RestController
@RequestMapping("/api/stats")
class UserStatsController(
    private val userStatsRepository: UserStatsRepository,
    private val auditLogger: AuditLogger,
    private val readinessUpdater: ReadinessUpdater
) {

    @GetMapping
    fun getStats(request: HttpServletRequest): ResponseEntity<UserStats> {
        val userId = extractUserId(request)
        val stats = userStatsRepository.findByUserId(userId)
            ?: throw NotFoundException("Stats not found for user")
        return ResponseEntity.ok(stats)
    }

    @PutMapping
    @Transactional
    fun updateStats(
        @RequestBody body: UpdateStatsRequest,
        request: HttpServletRequest
    ): ResponseEntity<UserStats> {
        val userId = extractUserId(request)
        val stats = userStatsRepository.findByUserIdForUpdate(userId)
            ?: throw NotFoundException("Stats not found for user")

        body.history?.let { stats.history = it }
        body.streak?.let { stats.streak = it }
        stats.lastActiveAt = Instant.now()
        stats.updatedAt = Instant.now()
        readinessUpdater.refresh(stats)

        auditLogger.log(eventType = "STATS_UPDATED", userId = userId)
        return ResponseEntity.ok(userStatsRepository.save(stats))
    }

    @PatchMapping("/streak")
    @Transactional
    fun updateStreak(
        @RequestBody body: Map<String, Int>,
        request: HttpServletRequest
    ): ResponseEntity<UserStats> {
        val userId = extractUserId(request)
        val stats = userStatsRepository.findByUserIdForUpdate(userId)
            ?: throw NotFoundException("Stats not found for user")

        body["streak"]?.let { stats.streak = it }
        stats.lastActiveAt = Instant.now()
        stats.updatedAt = Instant.now()

        return ResponseEntity.ok(userStatsRepository.save(stats))
    }

    @PatchMapping("/history")
    @Transactional
    fun appendHistory(
        @RequestBody entry: Map<String, Any>,
        request: HttpServletRequest
    ): ResponseEntity<UserStats> {
        val userId = extractUserId(request)
        val stats = userStatsRepository.findByUserIdForUpdate(userId)
            ?: throw NotFoundException("Stats not found for user")

        // A client resends an entry whose save it never heard of. The row lock makes copies take turns.
        val timestamp = entry["timestamp"]
        if (timestamp != null && stats.history.any { it["timestamp"] == timestamp && it["topic"] == entry["topic"] }) {
            return ResponseEntity.ok(stats)
        }

        stats.history = stats.history + entry
        stats.lastActiveAt = Instant.now()
        stats.updatedAt = Instant.now()
        readinessUpdater.refresh(stats)

        auditLogger.log(eventType = "HISTORY_APPENDED", userId = userId)
        return ResponseEntity.ok(userStatsRepository.save(stats))
    }

    private fun extractUserId(request: HttpServletRequest): UUID {
        return request.getAttribute("userId") as? UUID
            ?: throw UnauthorizedException()
    }
}
