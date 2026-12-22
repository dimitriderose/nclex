package com.nclex.scheduled

import com.nclex.audit.AuditLogger
import com.nclex.email.AccountEmails
import com.nclex.repository.AuditLogRepository
import com.nclex.repository.UserRepository
import io.mockk.*
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import java.time.Instant
import java.util.UUID

class AccountDeletionJobTest {

    private val userRepository: UserRepository = mockk()
    private val purger: AccountPurger = mockk()
    private val auditLogger: AuditLogger = mockk(relaxed = true)
    private val accountEmails: AccountEmails = mockk(relaxUnitFun = true)
    private val job = AccountDeletionJob(userRepository, purger, auditLogger, accountEmails)

    @Test
    fun `nothing due does nothing`() {
        every { userRepository.findIdsDueForDeletion(any()) } returns emptyList()

        job.processScheduledDeletions()

        verify { auditLogger wasNot Called }
    }

    @Test
    fun `one failure does not stop the others and alerts the admin`() {
        val (bad, gone, good) = List(3) { UUID.randomUUID() }
        every { userRepository.findIdsDueForDeletion(any()) } returns listOf(bad, gone, good)
        every { purger.purge(bad, any()) } throws IllegalStateException("boom")
        every { purger.purge(gone, any()) } returns false
        every { purger.purge(good, any()) } returns true

        job.processScheduledDeletions()

        verify {
            auditLogger.logSystemEvent(
                "DELETION_JOB_SUCCESS", mapOf("dueCount" to 3, "deletedCount" to 1, "failedCount" to 1)
            )
            auditLogger.logSystemEvent("DELETION_JOB_FAILED", mapOf("failedUserIds" to listOf(bad.toString())))
            accountEmails.sendDeletionFailureAlert(listOf(bad))
        }
    }

    @Test
    fun `purge skips an account that is no longer due`() {
        val auditLogRepository: AuditLogRepository = mockk()
        every { userRepository.findDueForDeletionForUpdate(any(), any()) } returns null

        assertThat(AccountPurger(userRepository, auditLogRepository).purge(UUID.randomUUID(), Instant.now())).isFalse()

        verify { auditLogRepository wasNot Called }
    }
}
