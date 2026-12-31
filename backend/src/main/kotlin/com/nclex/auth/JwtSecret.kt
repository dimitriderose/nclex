package com.nclex.auth

import org.springframework.boot.diagnostics.AbstractFailureAnalyzer
import org.springframework.boot.diagnostics.FailureAnalysis

// The shortest key HS256 takes.
private const val MIN_SECRET_BYTES = 32

// Values this repository has published, which anyone could sign logins with.
private val PUBLISHED_SECRETS = setOf(
    "dev-jwt-secret-change-in-production-at-least-32-chars",
    "<cryptographically random 256-bit string>",
)

/** The message never holds the secret, as it is printed. */
class UnusableJwtSecretException(message: String) : RuntimeException(message)

fun requireUsableJwtSecret(secret: String) {
    val problem = when {
        secret.isBlank() -> "JWT_SECRET is not set."
        // Also covers the old defaults in application.yml and .env.example.
        secret.trim().startsWith("change-me", ignoreCase = true) || secret.trim().lowercase() in PUBLISHED_SECRETS ->
            "JWT_SECRET is an example value published with the code, so anyone could use it to sign in as any user."
        secret.toByteArray().size < MIN_SECRET_BYTES -> "JWT_SECRET is shorter than $MIN_SECRET_BYTES bytes."
        else -> return
    }
    throw UnusableJwtSecretException(problem)
}

/** Shows the problem at startup without a stack trace. Registered in META-INF/spring.factories. */
class JwtSecretFailureAnalyzer : AbstractFailureAnalyzer<UnusableJwtSecretException>() {
    override fun analyze(rootFailure: Throwable, cause: UnusableJwtSecretException) = FailureAnalysis(
        cause.message,
        "Set JWT_SECRET to a random value of your own, for example the output of: openssl rand -base64 48",
        cause
    )
}
