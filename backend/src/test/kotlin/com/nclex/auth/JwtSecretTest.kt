package com.nclex.auth

import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.ValueSource
import org.springframework.beans.factory.BeanCreationException
import org.springframework.boot.env.YamlPropertySourceLoader
import org.springframework.core.env.MutablePropertySources
import org.springframework.core.env.PropertySourcesPropertyResolver
import org.springframework.core.io.ClassPathResource
import org.springframework.core.io.support.SpringFactoriesLoader
import org.springframework.boot.diagnostics.FailureAnalyzer

class JwtSecretTest {

    private fun build(secret: String) = JwtUtil(secret, 60_000, 60_000)

    @ParameterizedTest
    @ValueSource(strings = [
        "",
        "                                        ",
        "only-31-bytes-long-000000000000",
        "change-me-in-production-this-must-be-at-least-256-bits-long-for-hs256",
        "change-me-to-a-random-secret-at-least-32-characters",
        " Change-Me-to-a-random-secret-at-least-32-characters",
        "dev-jwt-secret-change-in-production-at-least-32-chars",
        "<cryptographically random 256-bit string>",
    ])
    fun `refuses a secret that is missing, short or published`(secret: String) {
        assertThatThrownBy { build(secret) }.isInstanceOf(UnusableJwtSecretException::class.java)
    }

    @Test
    fun `accepts 32 bytes, counted in UTF-8`() {
        build("only-32-bytes-long-0000000000000")
        build("é".repeat(16))
    }

    @Test
    fun `the message does not repeat the secret`() {
        for (secret in listOf("hunter2-short", "change-me-hunter2")) {
            assertThatThrownBy { build(secret) }.hasMessageNotContaining("hunter2")
        }
    }

    @Test
    fun `startup shows what is wrong and what to do`() {
        val analyzer = SpringFactoriesLoader.forDefaultResourceLocation()
            // Some of Spring Boot's own analyzers need a context to be built.
            .load(FailureAnalyzer::class.java, SpringFactoriesLoader.FailureHandler { _, _, _ -> })
            .filterIsInstance<JwtSecretFailureAnalyzer>()
            .single()
        val failure = BeanCreationException("jwtUtil", "failed", UnusableJwtSecretException("JWT_SECRET is not set."))

        val analysis = analyzer.analyze(failure)!!

        assertThat(analysis.description).isEqualTo("JWT_SECRET is not set.")
        assertThat(analysis.action).contains("Set JWT_SECRET", "openssl rand -base64 48")
    }

    @Test
    fun `application yml has no fallback secret`() {
        // The file itself: on the test classpath, config/application.yml adds a secret for tests.
        val sources = MutablePropertySources()
        YamlPropertySourceLoader().load("application", ClassPathResource("application.yml"))
            .forEach { sources.addLast(it) }

        assertThat(PropertySourcesPropertyResolver(sources).getProperty("nclex.jwt.secret")).isEmpty()
    }
}
