package com.nclex.twofactor

import com.nclex.exception.UnauthorizedException
import com.nclex.exception.ValidationException
import com.nclex.repository.UserRepository
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.util.UUID

/** The admin's switch for the whole site. It never changes anyone's own setup. */
@Service
class TwoFactorSwitch(
    private val policy: TwoFactorPolicy,
    private val users: UserRepository,
    private val confirmation: SecondStepConfirmation
) {
    val required: Boolean
        get() = policy.required

    /** Returns whether this changed anything. */
    @Transactional
    fun choose(adminId: UUID, required: Boolean, proof: SecondStepProof?, clientIp: String): Boolean {
        val changed = policy.required != required
        // Asking less of everyone needs more than a session: a stolen one must not be enough.
        if (changed && !required) {
            val admin = users.findByIdForUpdate(adminId) ?: throw UnauthorizedException()
            if (admin.twoFactorAt == null) {
                throw ValidationException("Set up two-factor sign-in for your own account first.")
            }
            confirmation.require(admin, proof, clientIp)
        }
        policy.choose(required)
        return changed
    }
}
