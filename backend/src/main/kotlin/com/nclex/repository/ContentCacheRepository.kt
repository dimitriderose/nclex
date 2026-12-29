package com.nclex.repository

import com.nclex.content.ContentCatalogue
import com.nclex.model.ContentCache
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.util.UUID

interface ContentCacheRepository : JpaRepository<ContentCache, UUID> {
    fun findByContentKey(contentKey: String): ContentCache?

    fun findByContentKeyIn(keys: List<String>): List<ContentCache>

    fun findBySource(source: String): List<ContentCache>

    @Query("""
        SELECT c FROM ContentCache c
        WHERE (LOWER(c.contentKey) LIKE LOWER(CONCAT('%', :query, '%'))
            OR LOWER(c.source) LIKE LOWER(CONCAT('%', :query, '%')))
        AND c.expiresAt > :now
        ORDER BY c.updatedAt DESC
    """)
    fun searchByKeyOrSource(query: String, now: Instant): List<ContentCache>

    @Transactional
    @Modifying
    @Query("DELETE FROM ContentCache c WHERE c.expiresAt < :now")
    fun deleteExpired(now: Instant): Int

    @Transactional
    @Modifying
    @Query("DELETE FROM ContentCache c WHERE c.contentKey NOT IN :keys")
    fun deleteKeysNotIn(keys: List<String>): Int

    @Query("SELECT c.contentKey FROM ContentCache c WHERE c.contentKey IN :keys AND c.expiresAt > :now")
    fun findUnexpiredKeys(keys: List<String>, now: Instant): List<String>

    @Query("""
        SELECT new map(
            COUNT(c) as total,
            SUM(CASE WHEN c.expiresAt < :now THEN 1 ELSE 0 END) as expired,
            MAX(c.updatedAt) as lastUpdated,
            MIN(c.createdAt) as oldest,
            MAX(c.createdAt) as newest
        )
        FROM ContentCache c WHERE c.source = :source
    """)
    fun getSourceStats(source: String, now: Instant): Map<String, Any?>
}

/** The unexpired rows of the first [limit] of [subjects] that have any, one list for each subject. */
fun ContentCacheRepository.findUnexpiredBySubject(subjects: List<String>, limit: Int): List<List<ContentCache>> {
    val stored = findUnexpiredKeys(subjects.flatMap(ContentCatalogue::keys), Instant.now()).toSet()
    val chosen = subjects.map { ContentCatalogue.keys(it).filter(stored::contains) }
        .filter { it.isNotEmpty() }
        .take(limit)
    val entries = findByContentKeyIn(chosen.flatten()).associateBy { it.contentKey }
    return chosen.map { keys -> keys.mapNotNull(entries::get) }
}
