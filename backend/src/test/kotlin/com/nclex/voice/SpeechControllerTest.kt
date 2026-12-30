package com.nclex.voice

import com.nclex.config.RateLimitService
import com.nclex.exception.RateLimitException
import com.nclex.exception.ValidationException
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import jakarta.servlet.http.HttpServletRequest
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test

class SpeechControllerTest {

    private val speechClient: SpeechClient = mockk()
    private val rateLimitService: RateLimitService = mockk()
    private val request: HttpServletRequest = mockk()
    private val controller = SpeechController(speechClient, rateLimitService)

    @BeforeEach
    fun setUp() {
        every { request.getAttribute("userId") } returns "student"
        every { speechClient.enabled } returns true
        every { speechClient.speak(any(), any()) } returns byteArrayOf(1, 2)
        every { rateLimitService.tryConsumeSpeech("student") } returns true
    }

    private fun speak(text: String = "Hello.", voice: String = "heart") =
        controller.speak(SpeakRequest(text, voice), request)

    @Test
    fun `returns audio that is not to be stored`() {
        val response = speak("a".repeat(500), "michael")

        assertThat(response.statusCode.value()).isEqualTo(200)
        assertThat(response.headers.contentType.toString()).isEqualTo("audio/mpeg")
        assertThat(response.headers.cacheControl).isEqualTo("no-store")
        assertThat(response.body).containsExactly(1, 2)
    }

    @Test
    fun `refuses blank or long text and unknown voices without using the limit`() {
        listOf(" " to "heart", "a".repeat(501) to "heart", "Hello." to "other").forEach { (text, voice) ->
            assertThatThrownBy { speak(text, voice) }.isInstanceOf(ValidationException::class.java)
        }
        verify(exactly = 0) { rateLimitService.tryConsumeSpeech(any()) }
        verify(exactly = 0) { speechClient.speak(any(), any()) }
    }

    @Test
    fun `stops at the hourly limit`() {
        every { rateLimitService.tryConsumeSpeech("student") } returns false

        assertThatThrownBy { speak() }.isInstanceOf(RateLimitException::class.java)
        verify(exactly = 0) { speechClient.speak(any(), any()) }
    }

    @Test
    fun `is unavailable when off or when the service fails`() {
        every { speechClient.speak(any(), any()) } returns null
        assertThat(speak().statusCode.value()).isEqualTo(503)

        every { speechClient.enabled } returns false
        assertThat(speak().statusCode.value()).isEqualTo(503)
        verify(exactly = 1) { rateLimitService.tryConsumeSpeech(any()) }
    }

    @Test
    fun `needs a signed in student`() {
        every { request.getAttribute("userId") } returns null

        assertThatThrownBy { speak() }.isInstanceOf(IllegalStateException::class.java)
    }

    @Test
    fun `lists the voices only while the service answers`() {
        every { speechClient.healthy() } returns true
        assertThat(controller.voices().voices.map { it.id }).containsExactly("heart", "bella", "emma", "michael")
        assertThat(controller.voices().voices.map { it.description })
            .containsExactly("American woman", "American woman", "British woman", "American man")

        every { speechClient.healthy() } returns false
        assertThat(controller.voices().voices).isEmpty()
    }
}
