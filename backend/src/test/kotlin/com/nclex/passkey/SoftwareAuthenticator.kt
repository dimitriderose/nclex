package com.nclex.passkey

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.fasterxml.jackson.dataformat.cbor.CBORFactory
import com.fasterxml.jackson.dataformat.cbor.CBORGenerator
import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.nio.ByteBuffer
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.util.Base64

private const val USER_PRESENT = 0x01
private const val USER_VERIFIED = 0x04
private const val HAS_CREDENTIAL = 0x40

/**
 * A passkey and the browser around it, doing the real cryptography: an ES256 key, "none"
 * attestation, and signed assertions. The settings let a test get one thing wrong at a time.
 */
class SoftwareAuthenticator(
    var origin: String = "http://localhost:3000",
    var rpId: String = "localhost"
) {
    var userVerified = true
    var counter = 0L
    var tamperSignature = false
    var userHandle: String? = null

    private val keys = KeyPairGenerator.getInstance("EC")
        .apply { initialize(ECGenParameterSpec("secp256r1")) }
        .generateKeyPair()
    private val id = kotlin.ByteArray(32).also { SecureRandom().nextBytes(it) }
    val credentialId: String = encode(id)
    private val json = ObjectMapper()

    /** The browser's answer to registration options. */
    fun create(options: JsonNode): Map<String, Any> {
        userHandle = options["user"]["id"].asText()
        val clientData = clientData("webauthn.create", options["challenge"].asText())
        val attested = kotlin.ByteArray(16) + // AAGUID
            ByteBuffer.allocate(2).putShort(id.size.toShort()).array() + id + coseKey()
        val attestation = cbor { out ->
            out.writeStartObject(3)
            out.writeStringField("fmt", "none")
            out.writeFieldName("attStmt")
            out.writeStartObject(0)
            out.writeEndObject()
            out.writeBinaryField("authData", authenticatorData(HAS_CREDENTIAL) + attested)
            out.writeEndObject()
        }
        return credential(
            mapOf("clientDataJSON" to encode(clientData), "attestationObject" to encode(attestation))
        )
    }

    /** The browser's answer to sign-in options. */
    fun get(options: JsonNode): Map<String, Any> {
        val clientData = clientData("webauthn.get", options["challenge"].asText())
        val authData = authenticatorData(0)
        val signature = Signature.getInstance("SHA256withECDSA").run {
            initSign(keys.private)
            update(authData + sha256(clientData))
            sign()
        }
        if (tamperSignature) signature[signature.lastIndex] = (signature.last() + 1).toByte()
        return credential(
            mapOf(
                "clientDataJSON" to encode(clientData),
                "authenticatorData" to encode(authData),
                "signature" to encode(signature),
                "userHandle" to userHandle
            )
        )
    }

    private fun credential(response: Map<String, Any?>): Map<String, Any> = mapOf(
        "id" to credentialId,
        "rawId" to credentialId,
        "type" to "public-key",
        "response" to response,
        "clientExtensionResults" to emptyMap<String, Any>()
    )

    private fun clientData(type: String, challenge: String): kotlin.ByteArray = json.writeValueAsBytes(
        mapOf("type" to type, "challenge" to challenge, "origin" to origin, "crossOrigin" to false)
    )

    private fun authenticatorData(extraFlags: Int): kotlin.ByteArray {
        val flags = USER_PRESENT or (if (userVerified) USER_VERIFIED else 0) or extraFlags
        return sha256(rpId.toByteArray()) + flags.toByte() +
            ByteBuffer.allocate(4).putInt(counter.toInt()).array()
    }

    private fun coseKey(): kotlin.ByteArray {
        val point = (keys.public as ECPublicKey).w
        return cbor { out ->
            out.writeStartObject(5)
            out.writeFieldId(1); out.writeNumber(2) // key type: EC
            out.writeFieldId(3); out.writeNumber(-7) // algorithm: ES256
            out.writeFieldId(-1); out.writeNumber(1) // curve: P-256
            out.writeFieldId(-2); out.writeBinary(fixed(point.affineX))
            out.writeFieldId(-3); out.writeBinary(fixed(point.affineY))
            out.writeEndObject()
        }
    }

    private fun cbor(write: (CBORGenerator) -> Unit): kotlin.ByteArray {
        val bytes = ByteArrayOutputStream()
        CBORFactory().createGenerator(bytes).use(write)
        return bytes.toByteArray()
    }

    // A coordinate as exactly 32 bytes.
    private fun fixed(value: BigInteger): kotlin.ByteArray {
        val raw = value.toByteArray().takeLast(32).toByteArray()
        return kotlin.ByteArray(32 - raw.size) + raw
    }

    private fun sha256(data: kotlin.ByteArray) = MessageDigest.getInstance("SHA-256").digest(data)

    private fun encode(data: kotlin.ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(data)
}
