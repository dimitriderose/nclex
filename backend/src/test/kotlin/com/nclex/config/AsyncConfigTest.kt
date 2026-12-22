package com.nclex.config

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.scheduling.annotation.EnableAsync
import org.springframework.scheduling.annotation.EnableScheduling

class AsyncConfigTest {

    @Test
    fun `AsyncConfig can be instantiated`() {
        val config = AsyncConfig()
        assertThat(config).isNotNull
    }

    @Test
    fun `AsyncConfig has EnableAsync annotation`() {
        val annotation = AsyncConfig::class.java.getAnnotation(EnableAsync::class.java)
        assertThat(annotation).isNotNull
    }

    @Test
    fun `AsyncConfig has EnableScheduling annotation`() {
        assertThat(AsyncConfig::class.java.getAnnotation(EnableScheduling::class.java)).isNotNull
    }
}
