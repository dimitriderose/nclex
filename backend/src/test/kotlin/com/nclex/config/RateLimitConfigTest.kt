package com.nclex.config

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

class RateLimitConfigTest {

    // Small capacities for testing
    private val rateLimitService = RateLimitService(
        loginCapacity = 3,
        loginRefillMinutes = 1,
        registerCapacity = 2,
        registerRefillMinutes = 1,
        claudeCapacity = 5,
        claudeRefillMinutes = 1,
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

    // ── tryConsumeLogin ─────────────────────────────────────────

    @Test
    fun `tryConsumeLogin succeeds within capacity`() {
        val ip = "10.0.0.1"
        assertThat(rateLimitService.tryConsumeLogin(ip)).isTrue()
        assertThat(rateLimitService.tryConsumeLogin(ip)).isTrue()
        assertThat(rateLimitService.tryConsumeLogin(ip)).isTrue()
    }

    @Test
    fun `tryConsumeLogin fails when capacity exceeded`() {
        val ip = "10.0.0.2"
        repeat(3) { rateLimitService.tryConsumeLogin(ip) }
        assertThat(rateLimitService.tryConsumeLogin(ip)).isFalse()
    }

    @Test
    fun `tryConsumeLogin different IPs have separate buckets`() {
        val ip1 = "10.0.0.3"
        val ip2 = "10.0.0.4"
        repeat(3) { rateLimitService.tryConsumeLogin(ip1) }
        // ip1 is exhausted
        assertThat(rateLimitService.tryConsumeLogin(ip1)).isFalse()
        // ip2 should still have capacity
        assertThat(rateLimitService.tryConsumeLogin(ip2)).isTrue()
    }

    // ── tryConsumeRegister ──────────────────────────────────────

    @Test
    fun `tryConsumeRegister succeeds within capacity`() {
        val ip = "10.0.1.1"
        assertThat(rateLimitService.tryConsumeRegister(ip)).isTrue()
        assertThat(rateLimitService.tryConsumeRegister(ip)).isTrue()
    }

    @Test
    fun `tryConsumeRegister fails when capacity exceeded`() {
        val ip = "10.0.1.2"
        repeat(2) { rateLimitService.tryConsumeRegister(ip) }
        assertThat(rateLimitService.tryConsumeRegister(ip)).isFalse()
    }

    @Test
    fun `tryConsumeRegister different IPs have separate buckets`() {
        val ip1 = "10.0.1.3"
        val ip2 = "10.0.1.4"
        repeat(2) { rateLimitService.tryConsumeRegister(ip1) }
        assertThat(rateLimitService.tryConsumeRegister(ip1)).isFalse()
        assertThat(rateLimitService.tryConsumeRegister(ip2)).isTrue()
    }

    // ── tryConsumeClaude ────────────────────────────────────────

    @Test
    fun `tryConsumeClaude succeeds within capacity`() {
        val userId = "user-1"
        repeat(5) {
            assertThat(rateLimitService.tryConsumeClaude(userId)).isTrue()
        }
    }

    @Test
    fun `tryConsumeClaude fails when capacity exceeded`() {
        val userId = "user-2"
        repeat(5) { rateLimitService.tryConsumeClaude(userId) }
        assertThat(rateLimitService.tryConsumeClaude(userId)).isFalse()
    }

    @Test
    fun `tryConsumeClaude different userIds have separate buckets`() {
        val user1 = "user-3"
        val user2 = "user-4"
        repeat(5) { rateLimitService.tryConsumeClaude(user1) }
        assertThat(rateLimitService.tryConsumeClaude(user1)).isFalse()
        assertThat(rateLimitService.tryConsumeClaude(user2)).isTrue()
    }

    // ── error reports and error audit rows ──────────────────────

    @Test
    fun `client error reports and error audit rows have separate limits`() {
        repeat(30) { assertThat(rateLimitService.tryConsumeClientError("10.0.2.1")).isTrue() }
        assertThat(rateLimitService.tryConsumeClientError("10.0.2.1")).isFalse()
        assertThat(rateLimitService.tryConsumeClientError("10.0.2.2")).isTrue()

        val left = List(120) { rateLimitService.takeErrorAudit("one") }
        assertThat(left.first()).isEqualTo(119)
        assertThat(left.last()).isEqualTo(0)
        assertThat(rateLimitService.takeErrorAudit("one")).isNull()
        assertThat(rateLimitService.takeErrorAudit("two")).isEqualTo(119)
    }
}
