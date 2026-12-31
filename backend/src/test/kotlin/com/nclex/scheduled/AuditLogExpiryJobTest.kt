package com.nclex.scheduled

import io.mockk.mockk
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test

class AuditLogExpiryJobTest {

    @Test
    fun `a retention that would empty the dashboard is refused at startup`() {
        for (days in listOf(0L, -1L, 29L)) {
            assertThatThrownBy { AuditLogExpiryJob(mockk(), mockk(), days) }
                .isInstanceOf(IllegalArgumentException::class.java)
        }
        AuditLogExpiryJob(mockk(), mockk(), 30)
    }
}
