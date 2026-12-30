package com.nclex.voice

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Test
import java.net.InetSocketAddress

class SpeechClientTest {

    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply { start() }
    private val url = "http://127.0.0.1:${server.address.port}/"

    @AfterEach
    fun stop() = server.stop(0)

    private fun on(path: String, handle: (HttpExchange) -> Unit) {
        server.createContext(path) { it.use(handle) }
    }

    private fun HttpExchange.reply(status: Int, body: ByteArray = ByteArray(0)) {
        sendResponseHeaders(status, if (body.isEmpty()) -1 else body.size.toLong())
        if (body.isNotEmpty()) responseBody.write(body)
    }

    @Test
    fun `sends the text and voice and returns the audio`() {
        var sent = ""
        var deadline: String? = null
        val audio = ByteArray(1_000_000) { it.toByte() }
        on("/speak") {
            sent = it.requestBody.readBytes().decodeToString()
            deadline = it.requestHeaders.getFirst("X-Deadline-Ms")
            it.reply(200, audio)
        }

        assertThat(SpeechClient(url, 5000).speak("Hello.", "bella")).isEqualTo(audio)
        assertThat(sent).isEqualTo("""{"text":"Hello.","voice":"bella"}""")
        assertThat(deadline).isEqualTo("4000")
    }

    @Test
    fun `gives nothing when the service refuses, is slow or is not there`() {
        on("/speak") { it.reply(503) }
        assertThat(SpeechClient(url, 5000).speak("Hello.", "heart")).isNull()

        server.removeContext("/speak")
        on("/speak") {
            Thread.sleep(500)
            it.reply(200, byteArrayOf(1))
        }
        assertThat(SpeechClient(url, 50).speak("Hello.", "heart")).isNull()

        assertThat(SpeechClient("http://127.0.0.1:1", 5000).speak("Hello.", "heart")).isNull()
    }

    @Test
    fun `is healthy only when the service says so`() {
        var status = 200
        on("/health") { it.reply(status) }
        val client = SpeechClient(url, 5000)

        assertThat(client.healthy()).isTrue()
        status = 503
        assertThat(client.healthy()).isFalse()
    }

    @Test
    fun `is off without an address`() {
        val client = SpeechClient(" ", 5000)

        assertThat(client.enabled).isFalse()
        assertThat(client.healthy()).isFalse()
    }
}
