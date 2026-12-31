package com.nclex.scheduled

import com.nclex.repository.AuditLogRepository
import com.nclex.repository.UserRepository
import org.springframework.stereotype.Component
import org.springframework.transaction.annotation.Propagation
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.util.UUID

@Component
class AccountPurger(
    private val userRepository: UserRepository,
    private val auditLogRepository: AuditLogRepository
) {
    /**
     * Hard deletes one account if it is still due. The row lock and the repeated due check
     * respect a cancellation that committed after the job listed the account.
     * Everything else that references the user is cascaded or anonymised by the database.
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    fun purge(userId: UUID, now: Instant): Boolean {
        val user = userRepository.findDueForDeletionForUpdate(userId, now) ?: return false
        // audit_log would only be anonymised by its foreign key; its rows must go entirely.
        auditLogRepository.deleteByUserId(user.id)
        auditLogRepository.anonymiseActor(user.id)
        userRepository.delete(user)
        return true
    }
}
