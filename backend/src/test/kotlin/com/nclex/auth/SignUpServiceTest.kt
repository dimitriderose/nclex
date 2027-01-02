package com.nclex.auth

import com.nclex.repository.SignUpCodeRepository
import io.mockk.mockk
import io.mockk.verify
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

class SignUpServiceTest {

    private val codes: SignUpCodeRepository = mockk()

    @Test
    fun `with open sign-up no code is made or asked for`() {
        val service = SignUpService(codes, approvalRequired = false, baseUrl = "http://localhost:3000")

        service.ensureCodeAtStartup()

        assertThat(service.admit(null)).isTrue()
        verify(exactly = 0) { codes.currentCode() }
        verify(exactly = 0) { codes.lock() }
    }
}
