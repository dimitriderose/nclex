package com.nclex.twofactor

import org.springframework.stereotype.Component
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.security.SecureRandom
import java.time.Clock
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

private const val STEP_SECONDS = 30L
private const val DIGITS = 6
private const val SECRET_BYTES = 20
// A phone's clock may be a little off, and typing takes a while.
private const val WINDOW = 1L
private const val ALGORITHM = "HmacSHA1"
private const val BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

/** The codes of authenticator apps, as RFC 6238 defines them. */
@Component
class Totp {
    internal var clock: Clock = Clock.systemUTC()
    private val random = SecureRandom()

    fun newSecret(): ByteArray = ByteArray(SECRET_BYTES).also(random::nextBytes)

    fun currentStep(): Long = clock.instant().epochSecond / STEP_SECONDS

    /** The step [code] belongs to, if it is near enough to now and later than [lastStep]. */
    fun matchingStep(secret: ByteArray, code: String, lastStep: Long? = null): Long? {
        val typed = code.filterNot { it.isWhitespace() }.toByteArray()
        val now = currentStep()
        return (now - WINDOW..now + WINDOW)
            .filter { lastStep == null || it > lastStep }
            // In constant time, so a guess can't be improved by timing it.
            .firstOrNull { MessageDigest.isEqual(codeAt(secret, it).toByteArray(), typed) }
    }

    fun codeAt(secret: ByteArray, step: Long): String {
        val mac = Mac.getInstance(ALGORITHM).apply { init(SecretKeySpec(secret, ALGORITHM)) }
        val hash = mac.doFinal(ByteBuffer.allocate(Long.SIZE_BYTES).putLong(step).array())
        val offset = hash.last().toInt() and 0x0f
        val number = ByteBuffer.wrap(hash, offset, Int.SIZE_BYTES).int and Int.MAX_VALUE
        return (number % 1_000_000).toString().padStart(DIGITS, '0')
    }
}

/** Without padding, as authenticator apps expect a key to be written. */
fun base32(bytes: ByteArray): String {
    val text = StringBuilder()
    var buffer = 0
    var bits = 0
    for (byte in bytes) {
        buffer = (buffer shl 8) or (byte.toInt() and 0xff)
        bits += 8
        while (bits >= 5) {
            bits -= 5
            text.append(BASE32[(buffer shr bits) and 31])
        }
    }
    if (bits > 0) text.append(BASE32[(buffer shl (5 - bits)) and 31])
    return text.toString()
}
