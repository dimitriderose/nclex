package com.nclex.passkey

import com.nclex.audit.AuditLogger
import com.nclex.email.AccountEmails
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import io.mockk.verifyOrder
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.mock.web.MockHttpServletRequest
import java.time.Instant
import java.util.UUID

class PasskeyControllerTest {

    private val passkeyService: PasskeyService = mockk()
    private val auditLogger: AuditLogger = mockk(relaxed = true)
    private val accountEmails: AccountEmails = mockk(relaxUnitFun = true)
    private val controller = PasskeyController(passkeyService, mockk(), auditLogger, accountEmails)

    @Test
    fun `the owner is told of a passkey once it has been added`() {
        val userId = UUID.randomUUID()
        val passkey = OwnPasskeyDto(UUID.randomUUID(), "Mac", Instant.now(), null, "abc")
        val request = MockHttpServletRequest().apply { setAttribute("userId", userId) }
        every { passkeyService.finishRegistration(userId, "c1", null, "Mac") } returns AddedPasskey(passkey, "a@b.com")

        val response = controller.register(RegisterPasskeyRequest("c1", null, "Mac"), request)

        assertThat(response.body).isEqualTo(passkey)
        // The service's transaction has committed by the time it returns.
        verifyOrder {
            passkeyService.finishRegistration(userId, "c1", null, "Mac")
            accountEmails.sendPasskeyAdded(userId, "a@b.com")
        }
        verify(exactly = 1) { accountEmails.sendPasskeyAdded(any(), any()) }
    }
}
