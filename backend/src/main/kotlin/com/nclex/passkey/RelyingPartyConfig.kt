package com.nclex.passkey

import com.yubico.webauthn.RelyingParty
import com.yubico.webauthn.data.AttestationConveyancePreference
import com.yubico.webauthn.data.PublicKeyCredentialParameters
import com.yubico.webauthn.data.RelyingPartyIdentity
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import java.net.URI

private const val RELYING_PARTY_NAME = "NCLEX Trainer"
private const val FALLBACK_BASE_URL = "http://localhost:3000"
private val DEFAULT_PORTS = mapOf("http" to 80, "https" to 443)

/** A passkey belongs to [id], and is only accepted from a page on [origin]. */
data class RelyingPartyAddress(val id: String, val origin: String) {
    companion object {
        /** From the public address of the app, written the way browsers write an origin. */
        fun from(baseUrl: String): RelyingPartyAddress {
            val trimmed = baseUrl.trim()
            // A bare host name is taken to be HTTPS, which passkeys need anyway.
            val url = URI(if ("://" in trimmed) trimmed else "https://$trimmed")
            val scheme = url.scheme.lowercase()
            val host = requireNotNull(url.host) { "APP_BASE_URL has no host name: $baseUrl" }.lowercase()
            val port = url.port.takeUnless { it == -1 || it == DEFAULT_PORTS[scheme] }
            return RelyingPartyAddress(host, "$scheme://$host" + (port?.let { ":$it" } ?: ""))
        }
    }
}

@Configuration
class RelyingPartyConfig {
    private val logger = LoggerFactory.getLogger(javaClass)

    @Bean
    fun relyingParty(
        @Value("\${nclex.app.base-url}") baseUrl: String,
        credentials: StoredCredentialRepository
    ): RelyingParty {
        val address = address(baseUrl)
        return RelyingParty.builder()
            .identity(RelyingPartyIdentity.builder().id(address.id).name(RELYING_PARTY_NAME).build())
            .credentialRepository(credentials)
            .origins(setOf(address.origin))
            // What Windows Hello, Apple and Google make. The library's longer default, with
            // post-quantum ones, is more than some devices accept. Only new passkeys are affected.
            .preferredPubkeyParams(
                listOf(
                    PublicKeyCredentialParameters.ES256,
                    PublicKeyCredentialParameters.EdDSA,
                    PublicKeyCredentialParameters.RS256
                )
            )
            // Which make of authenticator a student uses is no concern of ours.
            .attestationConveyancePreference(AttestationConveyancePreference.NONE)
            .allowUntrustedAttestation(true)
            // A counter that does not move forward means the passkey may have been copied.
            .validateSignatureCounter(true)
            .build()
    }
    // A bad setting costs passkeys only, so it must not stop the backend.
    private fun address(baseUrl: String): RelyingPartyAddress =
        try {
            RelyingPartyAddress.from(baseUrl)
        } catch (e: Exception) {
            logger.error(
                "APP_BASE_URL is blank or not a web address, so passkeys will not work. " +
                    "Set it to the public address of the frontend.",
                e
            )
            RelyingPartyAddress.from(FALLBACK_BASE_URL)
        }
}
