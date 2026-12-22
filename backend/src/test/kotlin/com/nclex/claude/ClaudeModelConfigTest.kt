package com.nclex.claude

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.boot.env.YamlPropertySourceLoader
import org.springframework.core.env.MapPropertySource
import org.springframework.core.env.MutablePropertySources
import org.springframework.core.env.PropertySourcesPropertyResolver
import org.springframework.core.io.ClassPathResource

/** Resolves the real application.yml against only the given variables, not the machine's own. */
class ClaudeModelConfigTest {

    private fun models(env: Map<String, String>): Map<String, String> {
        val sources = MutablePropertySources()
        sources.addLast(MapPropertySource("env", env))
        YamlPropertySourceLoader().load("application", ClassPathResource("application.yml"))
            .forEach { sources.addLast(it) }
        val resolver = PropertySourcesPropertyResolver(sources)
        return listOf("questions", "ngn", "flashcards", "voice", "chat")
            .associateWith { resolver.getRequiredProperty("nclex.claude.models.$it") }
    }

    private val defaults = mapOf(
        "questions" to "claude-sonnet-5-6",
        "ngn" to "claude-sonnet-5-6",
        "flashcards" to "claude-haiku-5-5",
        "voice" to "claude-sonnet-5-6",
        "chat" to "claude-sonnet-5-6"
    )

    @Test
    fun `defaults apply when nothing is set`() {
        assertThat(models(emptyMap())).isEqualTo(defaults)
    }

    @Test
    fun `CLAUDE_MODEL_QUESTIONS changes only question generation`() {
        assertThat(models(mapOf("CLAUDE_MODEL_QUESTIONS" to "claude-opus-5-6")))
            .isEqualTo(defaults + ("questions" to "claude-opus-5-6"))
    }
}
