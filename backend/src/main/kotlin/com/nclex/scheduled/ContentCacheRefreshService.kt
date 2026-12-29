package com.nclex.scheduled

import com.nclex.audit.AuditLogger
import com.nclex.content.ContentCatalogue
import com.nclex.model.ContentCache
import com.nclex.repository.ContentCacheRepository
import org.slf4j.LoggerFactory
import org.springframework.scheduling.annotation.Async
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Service
import java.time.Duration
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.concurrent.atomic.AtomicBoolean

/** The only writer of content_cache: what is stored there goes into the prompts that write questions. */
@Service
class ContentCacheRefreshService(
    private val contentCacheRepository: ContentCacheRepository,
    private val auditLogger: AuditLogger,
    private val sourceClient: ContentSourceClient
) {
    private val logger = LoggerFactory.getLogger(javaClass)
    private val running = AtomicBoolean()

    private companion object {
        /** Rows are refetched this long before they expire, so a failed night leaves usable text. */
        val REFRESH_AHEAD: Duration = Duration.ofDays(7)

        val TTL_DAYS = mapOf(
            ContentCatalogue.FDA_LABELS to 90,
            ContentCatalogue.RXNORM to 180,
            ContentCatalogue.MEDLINEPLUS to 30
        )
    }

    // ── Entry Points ─────────────────────────────────────────────────

    @Scheduled(cron = "\${nclex.cache.refresh-cron:0 30 2 * * *}")
    fun refreshAllSources() {
        if (!reserve()) {
            logger.info("Skipping scheduled content cache refresh: one is already running")
            return
        }
        try {
            refresh(ContentCatalogue.SOURCES, onlyDue = true)
            val deleted = contentCacheRepository.deleteExpired(Instant.now())
            if (deleted > 0) logger.info("Cleaned up {} expired cache entries", deleted)
            // Text search reaches any row, such as one written while a version with a public PUT still served.
            val keys = ContentCatalogue.SOURCES.flatMap { source ->
                ContentCatalogue.subjects(source).map { ContentCatalogue.key(source, it) }
            }
            val unknown = contentCacheRepository.deleteKeysNotIn(keys)
            if (unknown > 0) logger.warn("Deleted {} cache entries that are not in the catalogue", unknown)
        } finally {
            release()
        }
    }

    /** Claims the right to run a refresh. Whoever gets true must run [refreshReserved] or [release]. */
    fun reserve(): Boolean = running.compareAndSet(false, true)

    fun release() = running.set(false)

    /** Refetches everything for [source], or for all sources, after a successful [reserve]. */
    @Async
    fun refreshReserved(source: String?) {
        try {
            refresh(source?.let(::listOf) ?: ContentCatalogue.SOURCES, onlyDue = false)
        } finally {
            release()
        }
    }

    // ── Refresh ──────────────────────────────────────────────────────

    private fun refresh(sources: List<String>, onlyDue: Boolean) {
        logger.info("Starting content cache refresh of {}", sources)
        val startTime = Instant.now()

        val results = sources.associateWith { refreshSource(it, onlyDue) }

        val elapsed = Duration.between(startTime, Instant.now())
        val totalSuccess = results.values.sumOf { it.successCount }
        val totalFailed = results.values.sumOf { it.errors.size }

        logger.info(
            "Cache refresh complete: {} succeeded, {} failed, took {}ms",
            totalSuccess, totalFailed, elapsed.toMillis()
        )

        auditLogger.log(
            eventType = "CACHE_REFRESH_COMPLETE",
            metadata = mapOf(
                "results" to results.map { (source, r) ->
                    mapOf(
                        "source" to source,
                        "success" to r.successCount,
                        "failed" to r.errors.size,
                        "errors" to r.errors
                    )
                },
                "totalSuccess" to totalSuccess,
                "totalFailed" to totalFailed,
                "elapsedMs" to elapsed.toMillis()
            )
        )
    }

    private fun refreshSource(source: String, onlyDue: Boolean): RefreshResult {
        var successCount = 0
        val errors = mutableListOf<String>()

        for (subject in ContentCatalogue.subjects(source)) {
            val key = ContentCatalogue.key(source, subject)
            runCatching {
                val existing = contentCacheRepository.findByContentKey(key)
                if (!onlyDue || existing == null || existing.expiresAt.isBefore(Instant.now() + REFRESH_AHEAD)) {
                    save(existing, key, source, sourceClient.fetch(source, subject))
                    successCount++
                }
            }.onFailure { ex ->
                errors.add("$key: ${ex.message}")
                logger.warn("Failed to refresh {}: {}", key, ex.message)
            }
        }

        return RefreshResult(successCount, errors)
    }

    private fun save(existing: ContentCache?, key: String, source: String, data: Map<String, Any>) {
        val now = Instant.now()
        val ttlDays = TTL_DAYS.getValue(source)
        val expiresAt = now.plus(ttlDays.toLong(), ChronoUnit.DAYS)

        contentCacheRepository.save(
            existing?.copy(data = data, ttlDays = ttlDays, expiresAt = expiresAt, updatedAt = now)
                ?: ContentCache(contentKey = key, source = source, data = data, ttlDays = ttlDays, expiresAt = expiresAt)
        )
    }

    private data class RefreshResult(
        val successCount: Int,
        val errors: List<String>
    )
}
