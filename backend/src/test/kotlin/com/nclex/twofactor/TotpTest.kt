package com.nclex.twofactor

import com.nclex.question.MutableClock
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import java.time.Instant

class TotpTest {

    // The SHA-1 key of RFC 6238's test vectors.
    private val key = "12345678901234567890".toByteArray()
    private val clock = MutableClock(Instant.ofEpochSecond(1111111109))
    private val totp = Totp().also { it.clock = clock }

    @Test
    fun `codes match the RFC 6238 vectors`() {
        // The vectors have 8 digits; a 6 digit code is their last 6.
        listOf(
            59L to "94287082", 1111111109L to "07081804", 1111111111L to "14050471",
            1234567890L to "89005924", 2000000000L to "69279037", 20000000000L to "65353130"
        ).forEach { (time, code) ->
            assertThat(totp.codeAt(key, time / 30)).isEqualTo(code.takeLast(6))
        }
    }

    @Test
    fun `one step either side is accepted, with or without spaces`() {
        val now = totp.currentStep()
        for (step in now - 1..now + 1) {
            val code = totp.codeAt(key, step)
            assertThat(totp.matchingStep(key, code)).isEqualTo(step)
            assertThat(totp.matchingStep(key, " ${code.take(3)} ${code.drop(3)} ")).isEqualTo(step)
        }
        assertThat(totp.matchingStep(key, totp.codeAt(key, now - 2))).isNull()
        assertThat(totp.matchingStep(key, totp.codeAt(key, now + 2))).isNull()
        assertThat(totp.matchingStep(key, "")).isNull()
    }

    @Test
    fun `a step already used is refused`() {
        val now = totp.currentStep()
        val code = totp.codeAt(key, now)

        assertThat(totp.matchingStep(key, code, lastStep = now - 1)).isEqualTo(now)
        assertThat(totp.matchingStep(key, code, lastStep = now)).isNull()
        assertThat(totp.matchingStep(key, totp.codeAt(key, now - 1), lastStep = now)).isNull()
    }

    @Test
    fun `keys are 20 random bytes written in base32 without padding`() {
        assertThat(totp.newSecret()).hasSize(20).isNotEqualTo(totp.newSecret())
        assertThat(base32(key)).isEqualTo("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ")
        // RFC 4648's examples.
        assertThat(base32("f".toByteArray())).isEqualTo("MY")
        assertThat(base32("foobar".toByteArray())).isEqualTo("MZXW6YTBOI")
    }

    @Test
    fun `a key is encrypted with a fresh vector and unreadable under another secret`() {
        val cipher = SecretCipher("a".repeat(64))
        val stored = cipher.encrypt(key)

        assertThat(cipher.encrypt(key)).isNotEqualTo(stored)
        assertThat(cipher.decrypt(stored)).isEqualTo(key)
        assertThat(SecretCipher("b".repeat(64)).decrypt(stored)).isNull()
        assertThat(cipher.decrypt("not base64!")).isNull()
        assertThat(cipher.decrypt("AAAA")).isNull()
    }
}
