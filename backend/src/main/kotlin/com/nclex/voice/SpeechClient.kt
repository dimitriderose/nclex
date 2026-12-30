package com.nclex.voice

import io.netty.channel.ChannelOption
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.http.MediaType
import org.springframework.http.client.reactive.ReactorClientHttpConnector
import org.springframework.stereotype.Component
import org.springframework.web.reactive.function.client.WebClient
import reactor.core.publisher.Mono
import reactor.netty.http.client.HttpClient
import java.time.Duration

private const val CONNECT_TIMEOUT_MS = 1000
private const val MAX_AUDIO_BYTES = 4 * 1024 * 1024
private val HEALTH_TIMEOUT = Duration.ofSeconds(2)
/** Kept back from the service's deadline, for the audio to arrive in. */
private const val REPLY_MARGIN_MS = 1000

/** The speech service (speech/) that says text in a natural voice. */
@Component
class SpeechClient(
    @Value("\${nclex.speech.url:}") url: String,
    @Value("\${nclex.speech.timeout-ms:6000}") private val timeoutMs: Long
) {
    private val logger = LoggerFactory.getLogger(javaClass)
    private val baseUrl = url.trim().trimEnd('/')
    val enabled = baseUrl.isNotEmpty()

    private val client = WebClient.builder()
        .clientConnector(ReactorClientHttpConnector(
            HttpClient.create().option(ChannelOption.CONNECT_TIMEOUT_MILLIS, CONNECT_TIMEOUT_MS)
        ))
        .codecs { it.defaultCodecs().maxInMemorySize(MAX_AUDIO_BYTES) }
        .build()

    /** MP3 bytes, or null if the service can't give them in time. */
    fun speak(text: String, voice: String): ByteArray? = attempt(Duration.ofMillis(timeoutMs)) {
        client.post().uri("$baseUrl/speak")
            .contentType(MediaType.APPLICATION_JSON)
            // The service skips what it can't start before then
            .header("X-Deadline-Ms", (timeoutMs - REPLY_MARGIN_MS).coerceAtLeast(1).toString())
            .bodyValue(mapOf("text" to text, "voice" to voice))
            .retrieve()
            .bodyToMono(ByteArray::class.java)
    }

    fun healthy(): Boolean = enabled && attempt(HEALTH_TIMEOUT) {
        client.get().uri("$baseUrl/health").retrieve().toBodilessEntity()
    } != null

    private fun <T> attempt(timeout: Duration, request: () -> Mono<T>): T? = try {
        request().timeout(timeout).block()
    } catch (e: Exception) {
        // Only the kind of failure: what was sent holds student data
        logger.warn("Speech service request failed: {}", e.javaClass.simpleName)
        null
    }
}
