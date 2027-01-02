package com.nclex.twofactor

import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.stereotype.Component
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

private const val TRANSFORMATION = "AES/GCM/NoPadding"
private const val IV_BYTES = 12
private const val TAG_BITS = 128
// Keeps this key apart from everything else the JWT secret signs.
private const val KEY_LABEL = "nclex-totp-v1"

/** Encrypts the authenticator keys, so that a copy of the database alone can't make codes. */
@Component
class SecretCipher(@Value("\${nclex.jwt.secret}") jwtSecret: String) {
    private val logger = LoggerFactory.getLogger(javaClass)
    private val random = SecureRandom()
    private val key = SecretKeySpec(
        Mac.getInstance("HmacSHA256").run {
            init(SecretKeySpec(jwtSecret.toByteArray(), "HmacSHA256"))
            doFinal(KEY_LABEL.toByteArray())
        },
        "AES"
    )

    fun encrypt(secret: ByteArray): String {
        val iv = ByteArray(IV_BYTES).also(random::nextBytes)
        return Base64.getEncoder().encodeToString(iv + cipher(Cipher.ENCRYPT_MODE, iv).doFinal(secret))
    }

    /** Null if it can't be read, as after the JWT secret has been changed. Recovery codes still work then. */
    fun decrypt(stored: String): ByteArray? =
        try {
            val bytes = Base64.getDecoder().decode(stored)
            val iv = bytes.copyOfRange(0, IV_BYTES)
            cipher(Cipher.DECRYPT_MODE, iv).doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES)
        } catch (e: Exception) {
            logger.warn("An authenticator key could not be decrypted ({}). Was JWT_SECRET changed?", e.javaClass.simpleName)
            null
        }

    private fun cipher(mode: Int, iv: ByteArray): Cipher =
        Cipher.getInstance(TRANSFORMATION).apply { init(mode, key, GCMParameterSpec(TAG_BITS, iv)) }
}
