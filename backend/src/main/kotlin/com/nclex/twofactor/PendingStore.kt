package com.nclex.twofactor

import com.github.benmanes.caffeine.cache.Caffeine
import com.github.benmanes.caffeine.cache.Ticker
import org.springframework.stereotype.Component
import java.time.Duration
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger

private val TICKET_LIFETIME = Duration.ofMinutes(10)
private val APP_SETUP_LIFETIME = Duration.ofMinutes(30)
private const val MAX_PENDING = 10_000L

/** A sign-in whose password was right. [tokenVersion] is the user's as it was then. */
class SignInTicket(val userId: UUID, val tokenVersion: Int) {
    val wrongTries = AtomicInteger()
}

/** An authenticator key shown to the student but not yet proved to be in their app. */
class AppSetup(val userId: UUID, val tokenVersion: Int, val secret: ByteArray) {
    val wrongTries = AtomicInteger()
}

/** Held in memory, so like CeremonyStore this assumes one backend instance. */
class PendingStore<T : Any>(lifetime: Duration, ticker: Ticker?) {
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

    fun get(id: String?): T? = id?.let { cache.getIfPresent(it) }

    fun remove(id: String) = cache.invalidate(id)
}

@Component
class TwoFactorPending(
    // Nullable so Spring passes nothing; tests supply a fake clock.
    ticker: Ticker? = null
) {
    val tickets = PendingStore<SignInTicket>(TICKET_LIFETIME, ticker)
    val appSetups = PendingStore<AppSetup>(APP_SETUP_LIFETIME, ticker)
}
