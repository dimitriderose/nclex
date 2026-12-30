package com.nclex.textbook

import com.nclex.exception.UnauthorizedException
import io.mockk.every
import io.mockk.mockk
import jakarta.servlet.http.HttpServletRequest
import jakarta.validation.Validation
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import java.util.UUID

class TextbookControllerTest {

    private val controller = TextbookController(TextbookService())
    private val request: HttpServletRequest = mockk {
        every { getAttribute("userId") } returns UUID.randomUUID()
    }

    private fun titles(body: ChapterSearchRequest) = controller.chapters(body, request).body!!.map { it.title }

    @Test
    fun `the cited section comes first, once`() {
        val body = ChapterSearchRequest(
            text = "digoxin toxicity",
            source = "OpenRN Nursing Pharmacology, 6.9 Diuretics",
            limit = 5
        )

        assertThat(titles(body)).startsWith("6.9 Diuretics", "6.7 Cardiac Glycosides").doesNotHaveDuplicates()
    }

    @Test
    fun `one section unless more are asked for`() {
        assertThat(titles(ChapterSearchRequest(topic = "Management of Care"))).hasSize(1)
    }

    @Test
    fun `needs a signed-in user`() {
        val anonymous: HttpServletRequest = mockk { every { getAttribute("userId") } returns null }

        assertThatThrownBy { controller.chapters(ChapterSearchRequest(), anonymous) }
            .isInstanceOf(UnauthorizedException::class.java)
    }

    @Test
    fun `sizes are limited`() {
        val validator = Validation.buildDefaultValidatorFactory().validator
        fun invalid(body: ChapterSearchRequest) = validator.validate(body).map { it.propertyPath.toString() }

        assertThat(invalid(ChapterSearchRequest(text = "a".repeat(6000), limit = 5))).isEmpty()
        assertThat(
            invalid(
                ChapterSearchRequest(
                    text = "a".repeat(6001), topic = "a".repeat(256), subtopic = "a".repeat(256),
                    source = "a".repeat(256), limit = 6
                )
            )
        ).containsExactlyInAnyOrder("text", "topic", "subtopic", "source", "limit")
        assertThat(invalid(ChapterSearchRequest(limit = 0))).containsExactly("limit")
    }
}
