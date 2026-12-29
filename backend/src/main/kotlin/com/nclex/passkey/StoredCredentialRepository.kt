package com.nclex.passkey

import com.nclex.model.WebAuthnCredential
import com.nclex.repository.UserRepository
import com.nclex.repository.WebAuthnCredentialRepository
import com.yubico.webauthn.CredentialRepository
import com.yubico.webauthn.RegisteredCredential
import com.yubico.webauthn.data.ByteArray
import com.yubico.webauthn.data.PublicKeyCredentialDescriptor
import org.springframework.data.repository.findByIdOrNull
import org.springframework.stereotype.Component
import java.util.Optional

/** The WebAuthn library's view of the stored passkeys. The username is the email address. */
@Component
class StoredCredentialRepository(
    private val credentials: WebAuthnCredentialRepository,
    private val users: UserRepository
) : CredentialRepository {

    override fun getCredentialIdsForUsername(username: String): Set<PublicKeyCredentialDescriptor> {
        val user = users.findByEmail(username) ?: return emptySet()
        return credentials.findByUserIdOrderByCreatedAt(user.id)
            .map { PublicKeyCredentialDescriptor.builder().id(decode(it.credentialId)).build() }
            .toSet()
    }

    override fun getUserHandleForUsername(username: String): Optional<ByteArray> =
        Optional.ofNullable(users.findByEmail(username)?.let { userHandle(it.id) })

    override fun getUsernameForUserHandle(userHandle: ByteArray): Optional<String> =
        Optional.ofNullable(userIdOf(userHandle)?.let { users.findByIdOrNull(it)?.email })

    override fun lookup(credentialId: ByteArray, userHandle: ByteArray): Optional<RegisteredCredential> =
        Optional.ofNullable(
            find(credentialId)?.takeIf { it.userId == userIdOf(userHandle) }?.let(::registered)
        )

    override fun lookupAll(credentialId: ByteArray): Set<RegisteredCredential> =
        setOfNotNull(find(credentialId)?.let(::registered))

    private fun find(credentialId: ByteArray): WebAuthnCredential? =
        credentials.findByCredentialId(credentialId.base64Url)

    private fun registered(credential: WebAuthnCredential): RegisteredCredential =
        RegisteredCredential.builder()
            .credentialId(decode(credential.credentialId))
            .userHandle(userHandle(credential.userId))
            .publicKeyCose(decode(credential.publicKey))
            .signatureCount(credential.signCount)
            .build()

    private fun decode(value: String): ByteArray = ByteArray.fromBase64Url(value)
}
