package com.nclex.audit

import com.fasterxml.jackson.core.JsonToken
import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.claude.claudeUsageMetadata
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.ObjectProvider
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.web.reactive.function.client.WebClientCustomizer
import org.springframework.core.io.buffer.DataBuffer
import org.springframework.core.io.buffer.DataBufferUtils
import org.springframework.core.io.buffer.DefaultDataBufferFactory
import org.springframework.http.MediaType
import org.springframework.stereotype.Component
import org.springframework.web.context.request.RequestContextHolder
import org.springframework.web.context.request.ServletRequestAttributes
import org.springframework.web.reactive.function.client.ClientResponse
import org.springframework.web.reactive.function.client.ExchangeFilterFunction
import org.springframework.web.reactive.function.client.WebClient
import org.springframework.web.util.DefaultUriBuilderFactory
import reactor.core.publisher.Flux
import reactor.core.publisher.Mono
import reactor.core.scheduler.Schedulers
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

private val FAILED = mapOf<String, Any>("failed" to true)

/**
 * Logs one CLAUDE_CALL, with the tokens used, for each request to Claude made through the injected
 * [WebClient.Builder]. The chat proxy builds its own client and logs CLAUDE_CHAT.
 * A call that got an error status, or no complete reply, is marked `failed`: it is not billed.
 */
@Component
class ClaudeCallAudit(
    // Looked up when needed, so building a client does not depend on the database.
    private val auditLogger: ObjectProvider<AuditLogger>,
    @Value("\${nclex.claude.api-url:https://api.anthropic.com/v1/messages}") apiUrl: String
) : WebClientCustomizer {

    private val logger = LoggerFactory.getLogger(javaClass)
    private val claudeUrl = DefaultUriBuilderFactory().expand(apiUrl)
    private val mapper = ObjectMapper()

    private class Caller(val userId: UUID?, val path: String?)

    override fun customize(builder: WebClient.Builder) {
        builder.filter(ExchangeFilterFunction { request, next ->
            if (request.url() != claudeUrl) return@ExchangeFilterFunction next.exchange(request)
            // Read here: the request being served is known only to the calling thread.
            val caller = caller()
            Mono.defer {
                val logged = AtomicBoolean()
                val record = { usage: Map<String, Any> ->
                    if (logged.compareAndSet(false, true)) record(caller, usage)
                }
                next.exchange(request)
                    .flatMap { response -> counted(response, record) }
                    .onErrorResume { error ->
                        Mono.fromRunnable<ClientResponse> { record(FAILED) }
                            .subscribeOn(Schedulers.boundedElastic())
                            .then(Mono.error(error))
                    }
                    .doOnCancel { record(FAILED) } // a timeout cancels
            }
        })
    }

    /** Records the call, reading the tokens from the body and handing the same bytes on. */
    private fun counted(response: ClientResponse, record: (Map<String, Any>) -> Unit): Mono<ClientResponse> {
        val failed = response.statusCode().isError
        val streamed = response.headers().contentType()
            .map { it.equalsTypeAndSubtype(MediaType.TEXT_EVENT_STREAM) }
            .orElse(false)
        if (streamed) {
            return Mono.fromCallable { record(if (failed) FAILED else emptyMap()); response }.subscribeOn(Schedulers.boundedElastic())
        }
        return DataBufferUtils.join(response.bodyToFlux(DataBuffer::class.java))
            .map { buffer ->
                ByteArray(buffer.readableByteCount()).also {
                    buffer.read(it)
                    DataBufferUtils.release(buffer)
                }
            }
            .defaultIfEmpty(ByteArray(0))
            // The row is written with blocking JDBC, which the network thread must not wait on.
            .publishOn(Schedulers.boundedElastic())
            .map { bytes ->
                record(if (failed) FAILED else usageOf(bytes))
                response.mutate()
                    .body(Flux.defer { Flux.just<DataBuffer>(DefaultDataBufferFactory.sharedInstance.wrap(bytes)) })
                    .build()
            }
    }

    /** Reads only `model` and `usage`, so a large reply isn't built into a tree. */
    private fun usageOf(bytes: ByteArray): Map<String, Any> = try {
        mapper.factory.createParser(bytes).use { parser ->
            var model: String? = null
            var usage: Any? = null
            if (parser.nextToken() == JsonToken.START_OBJECT) {
                while (parser.nextToken() == JsonToken.FIELD_NAME) {
                    val name = parser.currentName()
                    val value = parser.nextToken()
                    when {
                        name == "model" && value == JsonToken.VALUE_STRING -> model = parser.text
                        name == "usage" -> usage = mapper.readValue(parser, Any::class.java)
                        else -> parser.skipChildren()
                    }
                }
            }
            claudeUsageMetadata(model, usage)
        }
    } catch (e: Exception) {
        emptyMap() // not JSON
    }

    private fun caller(): Caller {
        val request = (RequestContextHolder.getRequestAttributes() as? ServletRequestAttributes)?.request
        return Caller(request?.getAttribute("userId") as? UUID, request?.requestURI)
    }

    private fun record(caller: Caller, usage: Map<String, Any>) {
        try {
            auditLogger.getObject().log(
                eventType = "CLAUDE_CALL",
                userId = caller.userId,
                metadata = (caller.path?.let { mapOf("path" to it) } ?: emptyMap()) + usage
            )
        } catch (e: Exception) {
            logger.warn("Could not log a Claude call: {}", e.message)
        }
    }
}
