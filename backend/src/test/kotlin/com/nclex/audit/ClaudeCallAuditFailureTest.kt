package com.nclex.audit

import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.ObjectProvider
import org.springframework.http.HttpStatus
import org.springframework.web.reactive.function.client.ClientResponse
import org.springframework.web.reactive.function.client.WebClient
import reactor.core.publisher.Mono

class ClaudeCallAuditFailureTest {

    @Test
    fun `a failing audit log does not break the call`() {
        val provider: ObjectProvider<AuditLogger> = mockk()
        every { provider.getObject() } throws IllegalStateException("no database")
        val url = "http://claude.invalid/v1/messages"
        val builder = WebClient.builder().exchangeFunction { Mono.just(ClientResponse.create(HttpStatus.OK).build()) }
        ClaudeCallAudit(provider, url).customize(builder)

        val response = builder.build().post().uri(url).retrieve().toBodilessEntity().block()

        assertThat(response!!.statusCode).isEqualTo(HttpStatus.OK)
        verify { provider.getObject() }
    }
}
