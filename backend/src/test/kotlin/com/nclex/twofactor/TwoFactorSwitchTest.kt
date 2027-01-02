package com.nclex.twofactor

import com.nclex.exception.ValidationException
import com.nclex.model.User
import com.nclex.repository.UserRepository
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test

class TwoFactorSwitchTest {

    private val policy: TwoFactorPolicy = mockk(relaxUnitFun = true)
    private val users: UserRepository = mockk()
    private val confirmation: SecondStepConfirmation = mockk()
    private val switch = TwoFactorSwitch(policy, users, confirmation)

    // The gate normally stops such an admin first, so only this reaches the check.
    @Test
    fun `an admin who isn't set up cannot make it optional`() {
        val admin = User(email = "admin@test.com", passwordHash = "hash")
        every { policy.required } returns true
        every { users.findByIdForUpdate(admin.id) } returns admin

        assertThatThrownBy { switch.choose(admin.id, false, SecondStepProof(code = "123456"), "10.0.0.1") }
            .isInstanceOf(ValidationException::class.java)
            .hasMessage("Set up two-factor sign-in for your own account first.")

        verify(exactly = 0) { policy.choose(any()) }
    }
}
