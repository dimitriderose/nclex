package com.nclex.claude

import com.nclex.exception.ExternalServiceException
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.ValueSource

class ClaudeMessagesTest {

    private fun body(model: String) =
        claudeRequestBody(model, 100, "system", listOf(mapOf("role" to "user", "content" to "hi")), "low")

    @ParameterizedTest
    @ValueSource(strings = ["claude-sonnet-5-6", "claude-opus-5-6", "claude-haiku-5-5", "claude-sonnet-4-6", "claude-opus-4-5-20251101"])
    fun `effort is sent to models that accept it`(model: String) {
        assertThat(body(model)["output_config"]).isEqualTo(mapOf("effort" to "low"))
        assertThat(body(model)).doesNotContainKey("thinking")
    }

    @ParameterizedTest
    @ValueSource(
        strings = [
            "claude-haiku-4-5-20251001", "claude-haiku-4-5", "claude-sonnet-4-5-20250929",
            "claude-sonnet-4-20250514", "claude-opus-4-1-20250805", "claude-3-7-sonnet-20250219"
        ]
    )
    fun `effort is omitted for older models`(model: String) {
        assertThat(body(model)).doesNotContainKey("output_config")
    }

    private fun reply(stopReason: String, vararg blocks: Map<String, Any>) =
        mapOf("stop_reason" to stopReason, "content" to blocks.toList())

    private val thinking = mapOf("type" to "thinking", "thinking" to "", "signature" to "sig")
    private val text = mapOf("type" to "text", "text" to "Hello")

    @Test
    fun `text is read past a leading thinking block`() {
        assertThat(claudeReplyText(reply("end_turn", thinking, text))).isEqualTo("Hello")
    }

    @Test
    fun `refusal throws, even with empty content`() {
        assertThatThrownBy { claudeReplyText(reply("refusal")) }
            .isInstanceOf(ExternalServiceException::class.java)
            .hasMessageContaining("declined")
    }

    @Test
    fun `max_tokens throws, even with partial text`() {
        assertThatThrownBy { claudeReplyText(reply("max_tokens", thinking, text)) }
            .isInstanceOf(ExternalServiceException::class.java)
            .hasMessageContaining("cut off")
    }

    @Test
    fun `reply without a text block throws`() {
        assertThatThrownBy { claudeReplyText(reply("end_turn", thinking)) }
            .isInstanceOf(ExternalServiceException::class.java)
            .hasMessageContaining("No text content")
    }
}
