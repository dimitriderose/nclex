package com.nclex.flashcard

import com.nclex.audit.AuditLogger
import com.nclex.exception.UnauthorizedException
import com.nclex.model.AuditLog
import com.nclex.model.FlagCategory
import com.nclex.model.FlaggedQuestion
import io.mockk.*
import jakarta.servlet.http.HttpServletRequest
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.UUID

class FlashcardControllerTest {

    private val service: FlashcardService = mockk()
    private val auditLogger: AuditLogger = mockk()
    private val httpRequest: HttpServletRequest = mockk()
    private val controller = FlashcardController(service, auditLogger)

    private val userId = UUID.randomUUID()
    private val body = CreateFlashcardRequest(topic = "Pharm", rationale = "Secret rationale")
    private val card = FlaggedQuestion(userId = userId, topic = "Pharm", category = FlagCategory.FLASHCARD)

    @BeforeEach
    fun setUp() {
        every { httpRequest.getAttribute("userId") } returns userId
        every { auditLogger.log(any(), any(), any(), any(), any()) } returns AuditLog(eventType = "test")
    }

    @Test
    fun `new card returns 201 and audits only the topic`() {
        every { service.createCard(userId, body, ZoneId.of("America/New_York")) } returns FlashcardResult(card, true)

        val result = controller.createFlashcard(body, "America/New_York", httpRequest)

        assertThat(result.statusCode.value()).isEqualTo(201)
        assertThat(result.body).isEqualTo(card)
        verify {
            auditLogger.log(eq("FLASHCARD_CREATED"), eq(userId), any(), any(), eq(mapOf("topic" to "Pharm")))
        }
    }

    @Test
    fun `existing card returns 200 without an audit entry`() {
        every { service.createCard(userId, body, ZoneId.of("UTC")) } returns FlashcardResult(card, false)

        val result = controller.createFlashcard(body, "UTC", httpRequest)

        assertThat(result.statusCode.value()).isEqualTo(200)
        verify(exactly = 0) { auditLogger.log(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `a zone Java doesn't know counts as UTC`() {
        every { service.createCard(userId, body, ZoneOffset.UTC) } returns FlashcardResult(card, false)

        assertThat(controller.createFlashcard(body, "Etc/Unknown", httpRequest).statusCode.value()).isEqualTo(200)
    }

    @Test
    fun `unauthenticated request is refused`() {
        every { httpRequest.getAttribute("userId") } returns null

        assertThatThrownBy { controller.createFlashcard(body, "UTC", httpRequest) }
            .isInstanceOf(UnauthorizedException::class.java)
    }
}
