package com.nclex.config

import com.fasterxml.jackson.databind.ObjectMapper
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.CsvSource
import org.junit.jupiter.params.provider.ValueSource
import org.springframework.mock.web.MockFilterChain
import org.springframework.mock.web.MockHttpServletRequest
import org.springframework.mock.web.MockHttpServletResponse

class BodySizeLimitFilterTest {

    private val json = ObjectMapper()
    private val filter = BodySizeLimitFilter(json)

    /** The response, and whether the request went on. */
    private fun send(request: MockHttpServletRequest): Pair<MockHttpServletResponse, Boolean> {
        val response = MockHttpServletResponse()
        val chain = MockFilterChain()
        filter.doFilter(request, response, chain)
        return response to (chain.request != null)
    }

    private fun post(path: String, size: Int) =
        MockHttpServletRequest("POST", path).apply { setContent(ByteArray(size)) }

    private fun assertRefused(request: MockHttpServletRequest, status: Int, error: String) {
        val (response, passed) = send(request)
        assertThat(passed).isFalse()
        assertThat(response.status).isEqualTo(status)
        assertThat(response.contentType).startsWith("application/json")
        val body = json.readTree(response.contentAsByteArray)
        assertThat(body["error"].asText()).isEqualTo(error)
        assertThat(body["message"].asText()).isNotBlank()
        assertThat(body["requestId"].asText()).isNotBlank()
    }

    @ParameterizedTest
    @CsvSource(
        "/api/auth/passkey/login, 16384",
        "/api/auth/login, 16384",
        "/api/account/cancel-deletion, 16384",
        "/api/errors/report, 65536"
    )
    fun `a body up to the limit passes and one byte more is refused`(path: String, limit: Int) {
        assertThat(send(post(path, limit)).second).isTrue()
        assertRefused(post(path, limit + 1), 413, "PayloadTooLarge")
    }

    @ParameterizedTest
    @ValueSource(
        strings = [
            "/api/auth;x=1/passkey/login",
            "/api//auth/passkey/login",
            "/api/%61uth/passkey/login",
            "/api/account/cancel-deletion;x"
        ]
    )
    fun `a disguised path is limited all the same`(path: String) {
        assertRefused(post(path, 16385), 413, "PayloadTooLarge")
    }

    @ParameterizedTest
    @ValueSource(strings = ["/api/auth/passkey/login", "/api/account/cancel-deletion", "/api/errors/report"])
    fun `a chunked body is refused for stating no length`(path: String) {
        val request = MockHttpServletRequest("POST", path).apply { addHeader("Transfer-Encoding", "chunked") }

        assertRefused(request, 411, "LengthRequired")
    }

    @ParameterizedTest
    @ValueSource(strings = ["/api/auth/me", "/api/errors/report"])
    fun `a request without a body passes`(path: String) {
        assertThat(send(MockHttpServletRequest("GET", path)).second).isTrue()
    }

    @ParameterizedTest
    @ValueSource(strings = ["/api/claude/messages", "/api/account/password", "/api/authors"])
    fun `other paths are left alone`(path: String) {
        assertThat(send(post(path, 100_000)).second).isTrue()
        val chunked = MockHttpServletRequest("POST", path).apply { addHeader("Transfer-Encoding", "chunked") }
        assertThat(send(chunked).second).isTrue()
    }
}
