package com.nclex.email

import org.springframework.http.HttpHeaders
import org.springframework.http.MediaType
import org.springframework.web.reactive.function.client.WebClient
import java.time.Duration

class ResendEmailSender(
    private val apiKey: String,
    private val from: String,
    private val webClient: WebClient = WebClient.create(),
    private val apiUrl: String = "https://api.resend.com/emails",
    private val timeout: Duration = Duration.ofSeconds(10)
) : EmailSender {

    override val available = true

    override fun send(to: String, subject: String, text: String) {
        webClient.post()
            .uri(apiUrl)
            .header(HttpHeaders.AUTHORIZATION, "Bearer $apiKey")
            .contentType(MediaType.APPLICATION_JSON)
            .bodyValue(mapOf("from" to from, "to" to to, "subject" to subject, "text" to text))
            .retrieve()
            .toBodilessEntity()
            .timeout(timeout)
            .block()
    }
}
