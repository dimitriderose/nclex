package com.nclex.twofactor

import com.nclex.model.User
import org.springframework.stereotype.Component

/** A student's authenticator app, as far as the stored key still lets us check its codes. */
@Component
class AuthenticatorApp(
    private val totp: Totp,
    private val cipher: SecretCipher
) {
    /** False too when the key can't be decrypted any more: such an app is no second step. */
    fun worksFor(user: User): Boolean = user.totpEnabledAt != null && key(user) != null

    /** Whether [code] is right and unused. It is then used up, so call with the user's row locked. */
    fun accept(user: User, code: String): Boolean {
        val key = key(user) ?: return false
        user.totpLastStep = totp.matchingStep(key, code, user.totpLastStep) ?: return false
        return true
    }

    private fun key(user: User): ByteArray? = user.totpSecret?.let(cipher::decrypt)
}
