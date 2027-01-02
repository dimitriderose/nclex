package com.nclex.audit

import com.nclex.config.cappedAt
import com.nclex.model.AuditLog
import com.nclex.repository.AuditLogRepository
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Component
import java.util.UUID

// As long as the longest text an admin can correct, whose old wording is kept here alone.
private const val MAX_TEXT_LENGTH = 20_000

/** The limit for text quoted from a failed request or an error report. */
const val MAX_ERROR_TEXT_LENGTH = 2000

/**
 * Centralized audit logging utility.
 * Wraps AuditLogRepository with convenience methods for structured logging.
 */
@Component
class AuditLogger(
    private val auditLogRepository: AuditLogRepository
) {
    private val logger = LoggerFactory.getLogger(javaClass)

    fun log(
        eventType: String,
        userId: UUID? = null,
        actorId: UUID? = null,
        ipAddress: String? = null,
        metadata: Map<String, Any> = emptyMap()
    ): AuditLog {
        val capped = metadata.mapValues { (_, value) -> capText(value) as Any }
        logger.info("event={} userId={} metadata={}", eventType, userId, capped)

        val auditLog = AuditLog(
            eventType = eventType,
            userId = userId,
            actorId = actorId,
            ipAddress = ipAddress,
            metadata = capped
        )
        return runCatching {
            auditLogRepository.save(auditLog)
        }.onFailure { ex ->
            // Never let audit logging failures break the main flow
            logger.error("Failed to write audit log [{}]: {}", eventType, ex.message)
        }.getOrDefault(auditLog)
    }

    private fun capText(value: Any?): Any? = when (value) {
        is String -> value.cappedAt(MAX_TEXT_LENGTH)
        is Map<*, *> -> value.mapValues { capText(it.value) }
        is Collection<*> -> value.map(::capText)
        else -> value
    }

    fun logUserAction(
        eventType: String,
        userId: UUID,
        ipAddress: String? = null,
        metadata: Map<String, Any> = emptyMap()
    ): AuditLog = log(
        eventType = eventType,
        userId = userId,
        actorId = userId,
        ipAddress = ipAddress,
        metadata = metadata
    )

    fun logAdminAction(
        eventType: String,
        actorId: UUID,
        targetUserId: UUID? = null,
        ipAddress: String? = null,
        metadata: Map<String, Any> = emptyMap()
    ): AuditLog = log(
        eventType = eventType,
        userId = targetUserId,
        actorId = actorId,
        ipAddress = ipAddress,
        metadata = metadata
    )

    fun logSystemEvent(
        eventType: String,
        metadata: Map<String, Any> = emptyMap()
    ): AuditLog = log(
        eventType = eventType,
        metadata = metadata
    )
}
