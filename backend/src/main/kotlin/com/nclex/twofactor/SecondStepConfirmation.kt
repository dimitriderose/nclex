package com.nclex.twofactor

import com.fasterxml.jackson.databind.JsonNode
import com.nclex.config.RateLimitService
import com.nclex.exception.RateLimitException
import com.nclex.exception.ValidationException
import com.nclex.exception.WrongCodeException
import com.nclex.model.User
import com.nclex.passkey.PasskeyService
import com.nclex.repository.UserRepository
import org.springframework.stereotype.Component

/** One of: an app [code], a [recoveryCode], or a passkey's answer ([ceremonyId] and [credential]). */
data class SecondStepProof(
    val code: String? = null,
    val recoveryCode: String? = null,
    val ceremonyId: String? = null,
    val credential: JsonNode? = null
)

private const val ONE_WAY = "Confirm with your second step."
private const val WRONG_PASSKEY = "That passkey didn't work. Try again."

/** For a signed-in student to show it is really them, before something that weakens sign-in. */
@Component
class SecondStepConfirmation(
    private val app: AuthenticatorApp,
    private val recoveryCodes: RecoveryCodes,
    private val passkeys: PasskeyService,
    private val users: UserRepository,
    private val rateLimitService: RateLimitService
) {
    /** Call within a transaction, with the [user]'s row locked. */
    fun require(user: User, proof: SecondStepProof?) {
        val passkey = proof?.ceremonyId != null || proof?.credential != null
        if (proof == null || listOf(proof.code != null, proof.recoveryCode != null, passkey).count { it } != 1) {
            throw ValidationException(ONE_WAY)
        }
        if (!rateLimitService.tryConsumeSecondStep(user.id.toString())) {
            throw RateLimitException("Too many attempts. Try again later.")
        }
        when {
            proof.code != null -> {
                if (!app.accept(user, proof.code)) throw WrongCodeException(userId = user.id)
                users.save(user)
            }
            proof.recoveryCode != null -> if (!recoveryCodes.use(user.id, proof.recoveryCode)) {
                throw WrongCodeException(WRONG_RECOVERY_CODE, user.id)
            }
            else -> if (!passkeys.proves(user.id, proof.ceremonyId, proof.credential)) {
                throw WrongCodeException(WRONG_PASSKEY, user.id)
            }
        }
    }
}
