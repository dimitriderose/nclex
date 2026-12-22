package com.nclex.config

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.mock.web.MockHttpServletRequest

class RequestUtilsTest {

    private fun request(forwarded: String? = null) = MockHttpServletRequest().apply {
        remoteAddr = "10.0.0.1"
        forwarded?.let { addHeader("X-Forwarded-For", it) }
    }

    @Test
    fun `takes the first forwarded address, else the remote address`() {
        assertThat(resolveClientIp(request(" 203.0.113.7 , 10.0.0.2"))).isEqualTo("203.0.113.7")
        assertThat(resolveClientIp(request())).isEqualTo("10.0.0.1")
    }

    @Test
    fun `caps an oversized value at the audit column width`() {
        assertThat(resolveClientIp(request("a".repeat(500)))).isEqualTo("a".repeat(45))
    }
}
