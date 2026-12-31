package com.nclex.repository

import com.nclex.model.AuditLog
import org.springframework.data.domain.Page
import org.springframework.data.domain.Pageable
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.util.UUID

interface AuditLogRepository : JpaRepository<AuditLog, UUID> {
    fun findByUserIdOrderByCreatedAtDesc(userId: UUID): List<AuditLog>
    fun findByEventTypeOrderByCreatedAtDesc(eventType: String): List<AuditLog>

    @Query("""
        SELECT a FROM AuditLog a
        WHERE (:eventType IS NULL OR a.eventType = :eventType)
          AND (:userId IS NULL OR a.userId = :userId)
          AND a.createdAt BETWEEN :fromDate AND :toDate
          AND (:emailPattern = ''
              OR a.userId IN (SELECT u.id FROM User u WHERE LOWER(u.email) LIKE :emailPattern ESCAPE '\')
              OR a.actorId IN (SELECT u.id FROM User u WHERE LOWER(u.email) LIKE :emailPattern ESCAPE '\'))
        ORDER BY a.createdAt DESC
    """)
    fun findFiltered(
        eventType: String?,
        userId: UUID?,
        fromDate: Instant,
        toDate: Instant,
        emailPattern: String, // lower case, escaped with \; empty for any
        pageable: Pageable
    ): Page<AuditLog>

    @Query("""
        SELECT a FROM AuditLog a
        WHERE (:eventType IS NULL OR a.eventType = :eventType)
          AND (:userId IS NULL OR a.userId = :userId)
          AND a.createdAt BETWEEN :fromDate AND :toDate
          AND (:emailPattern = ''
              OR a.userId IN (SELECT u.id FROM User u WHERE LOWER(u.email) LIKE :emailPattern ESCAPE '\')
              OR a.actorId IN (SELECT u.id FROM User u WHERE LOWER(u.email) LIKE :emailPattern ESCAPE '\'))
        ORDER BY a.createdAt DESC
    """)
    fun findAllFiltered(
        eventType: String?,
        userId: UUID?,
        fromDate: Instant,
        toDate: Instant,
        emailPattern: String
    ): List<AuditLog>

    fun countByEventTypeAndCreatedAtAfter(eventType: String, after: Instant): Long

    fun countByEventTypeAndUserIdAndActorIdAndCreatedAtGreaterThanEqual(
        eventType: String,
        userId: UUID,
        actorId: UUID,
        from: Instant
    ): Long

    @Modifying
    @Query("DELETE FROM AuditLog a WHERE a.userId = :userId")
    fun deleteByUserId(userId: UUID)

    /**
     * For an account about to be deleted: what it did to others loses its address, and keeps a mark,
     * because actor_id is cleared with the account and the row would then look like the student's own.
     */
    @Modifying
    @Query(
        """
        UPDATE audit_log
        SET ip_address = NULL, metadata = metadata || jsonb_build_object('byAdministrator', true)
        WHERE actor_id = :actorId AND user_id IS DISTINCT FROM :actorId
        """,
        nativeQuery = true
    )
    fun anonymiseActor(actorId: UUID)

    @Modifying
    @Transactional
    @Query("DELETE FROM AuditLog a WHERE a.createdAt < :cutoff")
    fun deleteCreatedBefore(cutoff: Instant): Int
}
