package com.nclex.passkey

import com.nclex.model.WebAuthnCredential
import com.nclex.repository.WebAuthnCredentialRepository
import com.yubico.webauthn.RelyingParty
import org.springframework.stereotype.Component
import java.util.UUID

/**
 * Which passkeys can be the second step: those known to work at the address the app has now.
 * One made or last used at another domain stops counting, as it can't work here.
 */
@Component
class FactorPasskeys(
    private val credentials: WebAuthnCredentialRepository,
    private val relyingParty: RelyingParty
) {
    private val rpId: String
        get() = relyingParty.identity.id

    /** [credential] has just been made or used here. */
    fun mark(credential: WebAuthnCredential) {
        credential.factorRpId = rpId
    }

    fun counts(credential: WebAuthnCredential): Boolean = credential.factorRpId == rpId

    fun exist(userId: UUID): Boolean = credentials.existsByUserIdAndFactorRpId(userId, rpId)

    fun count(userId: UUID): Long = credentials.countByUserIdAndFactorRpId(userId, rpId)
}
