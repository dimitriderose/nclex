package com.nclex.voice

import com.nclex.config.RateLimitService
import com.nclex.exception.RateLimitException
import com.nclex.exception.ValidationException
import jakarta.servlet.http.HttpServletRequest
import org.springframework.http.CacheControl
import org.springframework.http.HttpStatus
import org.springframework.http.MediaType
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*

data class SpeakRequest(val text: String, val voice: String)
data class NaturalVoice(val id: String, val name: String, val description: String)
data class NaturalVoices(val voices: List<NaturalVoice>)

private const val MAX_SPEECH_TEXT = 500

/** The voices the speech service has, the default first. */
private val NATURAL_VOICES = listOf(
    NaturalVoice("heart", "Heart", "American woman"),
    NaturalVoice("bella", "Bella", "American woman"),
    NaturalVoice("emma", "Emma", "British woman"),
    NaturalVoice("michael", "Michael", "American man")
)

@RestController
@RequestMapping("/api/voice")
class SpeechController(
    private val speechClient: SpeechClient,
    private val rateLimitService: RateLimitService
) {

    @GetMapping("/voices")
    fun voices() = NaturalVoices(if (speechClient.healthy()) NATURAL_VOICES else emptyList())

    @PostMapping("/speak")
    fun speak(@RequestBody body: SpeakRequest, request: HttpServletRequest): ResponseEntity<ByteArray> {
        val userId = request.getAttribute("userId")?.toString()
            ?: throw IllegalStateException("Missing userId")

        if (!speechClient.enabled) return unavailable()
        if (body.text.isBlank() || body.text.length > MAX_SPEECH_TEXT) {
            throw ValidationException("Text must be 1 to $MAX_SPEECH_TEXT characters")
        }
        if (NATURAL_VOICES.none { it.id == body.voice }) throw ValidationException("Unknown voice")
        if (!rateLimitService.tryConsumeSpeech(userId)) throw RateLimitException("Rate limit exceeded")

        val audio = speechClient.speak(body.text, body.voice) ?: return unavailable()
        return ResponseEntity.ok()
            .contentType(MediaType.parseMediaType("audio/mpeg"))
            .cacheControl(CacheControl.noStore())
            .body(audio)
    }

    private fun unavailable(): ResponseEntity<ByteArray> = ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).build()
}
