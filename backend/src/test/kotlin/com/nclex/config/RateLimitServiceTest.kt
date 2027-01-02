package com.nclex.config

import com.github.benmanes.caffeine.cache.Ticker
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import java.time.Duration

class RateLimitServiceTest {

    // -- tryConsumeLogin --

    @Test
    fun `tryConsumeLogin succeeds capacity times then fails`() {
        val capacity = 5L
        val service = RateLimitService(
            loginCapacity = capacity,
            loginRefillMinutes = 60,
            registerCapacity = 10,
            registerRefillMinutes = 60,
            claudeCapacity = 10,
            claudeRefillMinutes = 60,
            forgotPasswordCapacity = 3,
            forgotPasswordRefillMinutes = 60,
            passwordCheckCapacity = 5,
            passwordCheckRefillMinutes = 15,
            flashcardCapacity = 2,
            flashcardRefillMinutes = 60,
            passkeyLoginCapacity = 5,
            passkeyLoginRefillMinutes = 15,
            passkeyOptionsCapacity = 60,
            passkeyOptionsRefillMinutes = 15,
            speechCapacity = 900,
            speechRefillMinutes = 60,
            exportCapacity = 5,
            exportRefillMinutes = 60,
            secondStepCapacity = 10,
            secondStepRefillMinutes = 60,
            secondStepUserCapacity = 30,
            clientErrorCapacity = 30,
            clientErrorRefillMinutes = 60,
            errorAuditCapacity = 120,
            errorAuditRefillMinutes = 60
        )

        val ip = "192.168.1.1"
        for (i in 1..capacity) {
            assertThat(service.tryConsumeLogin(ip))
                .describedAs("Attempt $i should succeed")
                .isTrue()
        }

        assertThat(service.tryConsumeLogin(ip))
            .describedAs("Attempt after capacity should fail")
            .isFalse()
    }

    // -- tryConsumeRegister --

    @Test
    fun `tryConsumeRegister succeeds capacity times then fails`() {
        val capacity = 3L
        val service = RateLimitService(
            loginCapacity = 10,
            loginRefillMinutes = 60,
            registerCapacity = capacity,
            registerRefillMinutes = 60,
            claudeCapacity = 10,
            claudeRefillMinutes = 60,
            forgotPasswordCapacity = 3,
            forgotPasswordRefillMinutes = 60,
            passwordCheckCapacity = 5,
            passwordCheckRefillMinutes = 15,
            flashcardCapacity = 2,
            flashcardRefillMinutes = 60,
            passkeyLoginCapacity = 5,
            passkeyLoginRefillMinutes = 15,
            passkeyOptionsCapacity = 60,
            passkeyOptionsRefillMinutes = 15,
            speechCapacity = 900,
            speechRefillMinutes = 60,
            exportCapacity = 5,
            exportRefillMinutes = 60,
            secondStepCapacity = 10,
            secondStepRefillMinutes = 60,
            secondStepUserCapacity = 30,
            clientErrorCapacity = 30,
            clientErrorRefillMinutes = 60,
            errorAuditCapacity = 120,
            errorAuditRefillMinutes = 60
        )

        val ip = "10.0.0.1"
        for (i in 1..capacity) {
            assertThat(service.tryConsumeRegister(ip))
                .describedAs("Attempt $i should succeed")
                .isTrue()
        }

        assertThat(service.tryConsumeRegister(ip))
            .describedAs("Attempt after capacity should fail")
            .isFalse()
    }

    // -- tryConsumeClaude --

    @Test
    fun `tryConsumeClaude succeeds capacity times then fails`() {
        val capacity = 4L
        val service = RateLimitService(
            loginCapacity = 10,
            loginRefillMinutes = 60,
            registerCapacity = 10,
            registerRefillMinutes = 60,
            claudeCapacity = capacity,
            claudeRefillMinutes = 60,
            forgotPasswordCapacity = 3,
            forgotPasswordRefillMinutes = 60,
            passwordCheckCapacity = 5,
            passwordCheckRefillMinutes = 15,
            flashcardCapacity = 2,
            flashcardRefillMinutes = 60,
            passkeyLoginCapacity = 5,
            passkeyLoginRefillMinutes = 15,
            passkeyOptionsCapacity = 60,
            passkeyOptionsRefillMinutes = 15,
            speechCapacity = 900,
            speechRefillMinutes = 60,
            exportCapacity = 5,
            exportRefillMinutes = 60,
            secondStepCapacity = 10,
            secondStepRefillMinutes = 60,
            secondStepUserCapacity = 30,
            clientErrorCapacity = 30,
            clientErrorRefillMinutes = 60,
            errorAuditCapacity = 120,
            errorAuditRefillMinutes = 60
        )

        val userId = "user-123"
        for (i in 1..capacity) {
            assertThat(service.tryConsumeClaude(userId))
                .describedAs("Attempt $i should succeed")
                .isTrue()
        }

        assertThat(service.tryConsumeClaude(userId))
            .describedAs("Attempt after capacity should fail")
            .isFalse()
    }

    // -- Different IPs/userIds use separate buckets --

    @Test
    fun `different IPs have separate login buckets`() {
        val service = RateLimitService(
            loginCapacity = 1,
            loginRefillMinutes = 60,
            registerCapacity = 10,
            registerRefillMinutes = 60,
            claudeCapacity = 10,
            claudeRefillMinutes = 60,
            forgotPasswordCapacity = 3,
            forgotPasswordRefillMinutes = 60,
            passwordCheckCapacity = 5,
            passwordCheckRefillMinutes = 15,
            flashcardCapacity = 2,
            flashcardRefillMinutes = 60,
            passkeyLoginCapacity = 5,
            passkeyLoginRefillMinutes = 15,
            passkeyOptionsCapacity = 60,
            passkeyOptionsRefillMinutes = 15,
            speechCapacity = 900,
            speechRefillMinutes = 60,
            exportCapacity = 5,
            exportRefillMinutes = 60,
            secondStepCapacity = 10,
            secondStepRefillMinutes = 60,
            secondStepUserCapacity = 30,
            clientErrorCapacity = 30,
            clientErrorRefillMinutes = 60,
            errorAuditCapacity = 120,
            errorAuditRefillMinutes = 60
        )

        assertThat(service.tryConsumeLogin("ip1")).isTrue()
        assertThat(service.tryConsumeLogin("ip1")).isFalse() // exhausted for ip1

        // ip2 still has capacity
        assertThat(service.tryConsumeLogin("ip2")).isTrue()
    }

    @Test
    fun `different IPs have separate register buckets`() {
        val service = RateLimitService(
            loginCapacity = 10,
            loginRefillMinutes = 60,
            registerCapacity = 1,
            registerRefillMinutes = 60,
            claudeCapacity = 10,
            claudeRefillMinutes = 60,
            forgotPasswordCapacity = 3,
            forgotPasswordRefillMinutes = 60,
            passwordCheckCapacity = 5,
            passwordCheckRefillMinutes = 15,
            flashcardCapacity = 2,
            flashcardRefillMinutes = 60,
            passkeyLoginCapacity = 5,
            passkeyLoginRefillMinutes = 15,
            passkeyOptionsCapacity = 60,
            passkeyOptionsRefillMinutes = 15,
            speechCapacity = 900,
            speechRefillMinutes = 60,
            exportCapacity = 5,
            exportRefillMinutes = 60,
            secondStepCapacity = 10,
            secondStepRefillMinutes = 60,
            secondStepUserCapacity = 30,
            clientErrorCapacity = 30,
            clientErrorRefillMinutes = 60,
            errorAuditCapacity = 120,
            errorAuditRefillMinutes = 60
        )

        assertThat(service.tryConsumeRegister("ip1")).isTrue()
        assertThat(service.tryConsumeRegister("ip1")).isFalse()

        assertThat(service.tryConsumeRegister("ip2")).isTrue()
    }

    @Test
    fun `different userIds have separate claude buckets`() {
        val service = RateLimitService(
            loginCapacity = 10,
            loginRefillMinutes = 60,
            registerCapacity = 10,
            registerRefillMinutes = 60,
            claudeCapacity = 1,
            claudeRefillMinutes = 60,
            forgotPasswordCapacity = 3,
            forgotPasswordRefillMinutes = 60,
            passwordCheckCapacity = 5,
            passwordCheckRefillMinutes = 15,
            flashcardCapacity = 2,
            flashcardRefillMinutes = 60,
            passkeyLoginCapacity = 5,
            passkeyLoginRefillMinutes = 15,
            passkeyOptionsCapacity = 60,
            passkeyOptionsRefillMinutes = 15,
            speechCapacity = 900,
            speechRefillMinutes = 60,
            exportCapacity = 5,
            exportRefillMinutes = 60,
            secondStepCapacity = 10,
            secondStepRefillMinutes = 60,
            secondStepUserCapacity = 30,
            clientErrorCapacity = 30,
            clientErrorRefillMinutes = 60,
            errorAuditCapacity = 120,
            errorAuditRefillMinutes = 60
        )

        assertThat(service.tryConsumeClaude("user-a")).isTrue()
        assertThat(service.tryConsumeClaude("user-a")).isFalse()

        assertThat(service.tryConsumeClaude("user-b")).isTrue()
    }

    @Test
    fun `login and register buckets are independent for same IP`() {
        val service = RateLimitService(
            loginCapacity = 1,
            loginRefillMinutes = 60,
            registerCapacity = 1,
            registerRefillMinutes = 60,
            claudeCapacity = 10,
            claudeRefillMinutes = 60,
            forgotPasswordCapacity = 3,
            forgotPasswordRefillMinutes = 60,
            passwordCheckCapacity = 5,
            passwordCheckRefillMinutes = 15,
            flashcardCapacity = 2,
            flashcardRefillMinutes = 60,
            passkeyLoginCapacity = 5,
            passkeyLoginRefillMinutes = 15,
            passkeyOptionsCapacity = 60,
            passkeyOptionsRefillMinutes = 15,
            speechCapacity = 900,
            speechRefillMinutes = 60,
            exportCapacity = 5,
            exportRefillMinutes = 60,
            secondStepCapacity = 10,
            secondStepRefillMinutes = 60,
            secondStepUserCapacity = 30,
            clientErrorCapacity = 30,
            clientErrorRefillMinutes = 60,
            errorAuditCapacity = 120,
            errorAuditRefillMinutes = 60
        )

        val ip = "shared-ip"
        assertThat(service.tryConsumeLogin(ip)).isTrue()
        assertThat(service.tryConsumeLogin(ip)).isFalse()

        // Register bucket is independent
        assertThat(service.tryConsumeRegister(ip)).isTrue()
    }

    // -- forgot password and current-password checks --

    @Test
    fun `forgot password limits IPs and emails separately and password checks per user`() {
        val service = RateLimitService(10, 60, 10, 60, 10, 60, 2, 60, 1, 15, 2, 60, 5, 15, 20, 15, 900, 60, 5, 60, 10, 60, 30, 30, 60, 120, 60)

        repeat(2) { assertThat(service.tryConsumeForgotPasswordIp("ip1")).isTrue() }
        assertThat(service.tryConsumeForgotPasswordIp("ip1")).isFalse()
        repeat(2) { assertThat(service.tryConsumeForgotPasswordEmail("a@b.com")).isTrue() }
        assertThat(service.tryConsumeForgotPasswordEmail("a@b.com")).isFalse()
        assertThat(service.tryConsumeForgotPasswordEmail("c@d.com")).isTrue()

        assertThat(service.tryConsumePasswordCheck("user-a")).isTrue()
        assertThat(service.tryConsumePasswordCheck("user-a")).isFalse()
        assertThat(service.tryConsumePasswordCheck("user-b")).isTrue()
    }

    // -- bucket eviction --

    @Test
    fun `a bucket is dropped only after a whole refill window without access`() {
        var nanos = 0L
        val service = RateLimitService(1, 15, 1, 60, 1, 60, 1, 60, 1, 15, 1, 60, 5, 15, 20, 15, 900, 60, 1, 60, 10, 60, 30, 30, 60, 120, 60, Ticker { nanos })

        assertThat(service.tryConsumeLogin("ip1")).isTrue()
        nanos += Duration.ofMinutes(14).toNanos()
        assertThat(service.tryConsumeLogin("ip1")).isFalse()
        // The refused attempt was an access, so the window starts again.
        nanos += Duration.ofMinutes(14).toNanos()
        assertThat(service.tryConsumeLogin("ip1")).isFalse()

        nanos += Duration.ofMinutes(15).toNanos()
        service.loginBuckets.cleanUp()
        assertThat(service.loginBuckets.estimatedSize()).isZero()
        assertThat(service.tryConsumeLogin("ip1")).isTrue()
    }

    @Test
    fun `every bucket cache is capped and expires after its own window`() {
        val service = RateLimitService(1, 1, 1, 2, 1, 3, 1, 4, 1, 5, 1, 6, 5, 15, 20, 15, 1, 7, 1, 8, 10, 60, 30, 30, 60, 120, 60)

        listOf(
            service.loginBuckets to 1L,
            service.registerBuckets to 2L,
            service.claudeBuckets to 3L,
            service.forgotPasswordIpBuckets to 4L,
            service.forgotPasswordEmailBuckets to 4L,
            service.passwordCheckBuckets to 5L,
            service.flashcardBuckets to 6L,
            service.speechBuckets to 7L,
            service.exportBuckets to 8L
        ).forEach { (cache, minutes) ->
            assertThat(cache.policy().eviction().orElseThrow().maximum).isEqualTo(100_000L)
            assertThat(cache.policy().expireAfterAccess().orElseThrow().expiresAfter)
                .isEqualTo(Duration.ofMinutes(minutes))
        }
    }

    @Test
    fun `flashcard bucket is per user and separate from the claude bucket`() {
        val service = RateLimitService(
            loginCapacity = 10,
            loginRefillMinutes = 60,
            registerCapacity = 10,
            registerRefillMinutes = 60,
            claudeCapacity = 1,
            claudeRefillMinutes = 60,
            forgotPasswordCapacity = 3,
            forgotPasswordRefillMinutes = 60,
            passwordCheckCapacity = 5,
            passwordCheckRefillMinutes = 15,
            flashcardCapacity = 2,
            flashcardRefillMinutes = 60,
            passkeyLoginCapacity = 5,
            passkeyLoginRefillMinutes = 15,
            passkeyOptionsCapacity = 60,
            passkeyOptionsRefillMinutes = 15,
            speechCapacity = 900,
            speechRefillMinutes = 60,
            exportCapacity = 5,
            exportRefillMinutes = 60,
            secondStepCapacity = 10,
            secondStepRefillMinutes = 60,
            secondStepUserCapacity = 30,
            clientErrorCapacity = 30,
            clientErrorRefillMinutes = 60,
            errorAuditCapacity = 120,
            errorAuditRefillMinutes = 60
        )

        assertThat(service.tryConsumeClaude("user-a")).isTrue()
        assertThat(service.tryConsumeClaude("user-a")).isFalse()

        assertThat(service.tryConsumeFlashcard("user-a")).isTrue()
        assertThat(service.tryConsumeFlashcard("user-a")).isTrue()
        assertThat(service.tryConsumeFlashcard("user-a")).isFalse()
        assertThat(service.tryConsumeFlashcard("user-b")).isTrue()
    }

    @Test
    fun `background work leaves the student part of the claude bucket`() {
        val service = RateLimitService(1, 1, 1, 1, 22, 60, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 10, 60, 30, 30, 60, 120, 60, Ticker { 0 })

        assertThat(service.tryConsumeBackgroundClaude("user-a")).isTrue()
        assertThat(service.tryConsumeBackgroundClaude("user-a")).isTrue()
        assertThat(service.tryConsumeBackgroundClaude("user-a")).isFalse()

        repeat(CLAUDE_CALLS_KEPT_FROM_BACKGROUND) { assertThat(service.tryConsumeClaude("user-a")).isTrue() }
        assertThat(service.tryConsumeClaude("user-a")).isFalse()
    }

    @Test
    fun `speech bucket is per user and separate from the claude bucket`() {
        val service = RateLimitService(1, 1, 1, 1, 1, 60, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 60, 1, 1, 10, 60, 30, 30, 60, 120, 60)

        repeat(2) { assertThat(service.tryConsumeSpeech("user-a")).isTrue() }
        assertThat(service.tryConsumeSpeech("user-a")).isFalse()
        assertThat(service.tryConsumeSpeech("user-b")).isTrue()
        assertThat(service.tryConsumeClaude("user-a")).isTrue()
    }

    @Test
    fun `a refunded call is put back, never above capacity`() {
        val service = RateLimitService(1, 1, 1, 1, 2, 60, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 60, 1, 1, 10, 60, 30, 30, 60, 120, 60)

        assertThat(service.tryConsumeClaude("user-a")).isTrue()
        repeat(2) { service.refundClaude("user-a") }

        repeat(2) { assertThat(service.tryConsumeClaude("user-a")).isTrue() }
        assertThat(service.tryConsumeClaude("user-a")).isFalse()
    }

    @Test
    fun `refunds run out, so failing calls are limited too`() {
        val service = RateLimitService(1, 1, 1, 1, 2, 60, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 60, 1, 1, 10, 60, 30, 30, 60, 120, 60)

        repeat(4) {
            assertThat(service.tryConsumeClaude("user-a")).isTrue()
            service.refundClaude("user-a")
        }

        assertThat(service.tryConsumeClaude("user-a")).isFalse()
    }
}
