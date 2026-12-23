package com.nclex.config

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.mock.web.MockHttpServletRequest

class RequestUtilsTest {

    private fun request(realIp: String? = null, forwarded: String? = null) = MockHttpServletRequest().apply {
        remoteAddr = "10.0.0.1"
        realIp?.let { addHeader("X-Real-IP", it) }
        forwarded?.let { addHeader("X-Forwarded-For", it) }
    }

    @Test
    fun `takes the proxy's X-Real-IP, trimmed`() {
        assertThat(resolveClientIp(request(" 203.0.113.7 "))).isEqualTo("203.0.113.7")
    }

    @Test
    fun `falls back to the remote address without a usable X-Real-IP`() {
        assertThat(resolveClientIp(request())).isEqualTo("10.0.0.1")
        assertThat(resolveClientIp(request("  "))).isEqualTo("10.0.0.1")
    }

    @Test
    fun `ignores a forged X-Forwarded-For`() {
        assertThat(resolveClientIp(request(forwarded = "198.51.100.9"))).isEqualTo("10.0.0.1")
        assertThat(resolveClientIp(request("203.0.113.7", "198.51.100.9"))).isEqualTo("203.0.113.7")
    }

    @Test
    fun `caps an oversized value at the audit column width`() {
        assertThat(resolveClientIp(request("a".repeat(500)))).isEqualTo("a".repeat(45))
    }
}
