package com.nclex.twofactor

import com.nclex.model.User
import com.nclex.repository.WebAuthnCredentialRepository
import org.springframework.stereotype.Component
import java.time.Instant

const val OWN_TWO_FACTOR_RESET = "You can't reset your own two-factor sign-in"

/** Takes a student's two-factor sign-in away. */
@Component
class TwoFactorReset(
    private val passkeys: WebAuthnCredentialRepository,
    private val recoveryCodes: RecoveryCodes
) {
    /**
     * Puts a locked [user] back to before setup, keeping their passkeys as they are. The caller
     * saves the user, within its own transaction.
     */
    fun turnOff(user: User) {
        user.twoFactorAt = null
        user.totpSecret = null
        user.totpEnabledAt = null
        user.totpLastStep = null
        user.updatedAt = Instant.now()
        recoveryCodes.delete(user.id)
    }

    /** For an admin helping someone who has lost their second step. The caller also ends the sessions. */
    fun clear(user: User) {
        turnOff(user)
        // They may be on the lost phone. Signing in with one makes it count again.
        passkeys.findByUserIdOrderByCreatedAt(user.id).forEach { it.factorRpId = null }
    }
}
