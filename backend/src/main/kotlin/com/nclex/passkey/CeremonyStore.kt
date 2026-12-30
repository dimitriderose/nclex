package com.nclex.passkey

import com.github.benmanes.caffeine.cache.Caffeine
import com.github.benmanes.caffeine.cache.Ticker
import com.yubico.webauthn.AssertionRequest
import com.yubico.webauthn.data.PublicKeyCredentialCreationOptions
import org.springframework.stereotype.Component
import java.time.Duration
import java.util.UUID

private val REGISTRATION_LIFETIME = Duration.ofMinutes(5)
// Longer: the sign-in page holds one ready for passkey autofill, and replacing it often would
// use up the address's allowance and could cut off a device that is busy verifying.
private val SIGN_IN_LIFETIME = Duration.ofMinutes(30)
private const val MAX_PENDING = 10_000L

/** [tokenVersion] is the user's as the registration began: a password change since then voids it. */
data class PendingRegistration(
    val userId: UUID,
    val tokenVersion: Int,
    val options: PublicKeyCredentialCreationOptions
)

/**
 * Challenges waiting for their answer. Each is handed out once, whether or not the answer turns
 * out to be good. Held in memory, so like RateLimitService this assumes one backend instance.
 */
@Component
class CeremonyStore(
    // Nullable so Spring passes nothing; tests supply a fake clock.
    ticker: Ticker? = null
) {
    // Apart, so that a flood of sign-in requests cannot push out registrations.
    private val registrations = Pending<PendingRegistration>(REGISTRATION_LIFETIME, ticker)
    private val signIns = Pending<AssertionRequest>(SIGN_IN_LIFETIME, ticker)

    fun add(registration: PendingRegistration): String = registrations.add(registration)

    fun add(signIn: AssertionRequest): String = signIns.add(signIn)

    fun takeRegistration(ceremonyId: String?): PendingRegistration? = registrations.take(ceremonyId)

    fun takeSignIn(ceremonyId: String?): AssertionRequest? = signIns.take(ceremonyId)

    private class Pending<T : Any>(lifetime: Duration, ticker: Ticker?) {
        private val cache = Caffeine.newBuilder()
            .expireAfterWrite(lifetime)
            .maximumSize(MAX_PENDING)
            .ticker(ticker ?: Ticker.systemTicker())
            .build<String, T>()

        fun add(value: T): String {
            // Random from SecureRandom, so an id cannot be guessed.
            val id = UUID.randomUUID().toString()
            cache.put(id, value)
            return id
        }

        // Removal is atomic: of two requests with one id, only one gets the ceremony.
        fun take(id: String?): T? = id?.let { cache.asMap().remove(it) }
    }
}
