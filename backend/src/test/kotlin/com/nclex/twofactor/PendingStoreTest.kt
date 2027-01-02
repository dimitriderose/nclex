package com.nclex.twofactor

import com.github.benmanes.caffeine.cache.Ticker
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import java.time.Duration
import java.util.UUID

class PendingStoreTest {

    private var nanos = 0L
    private val pending = TwoFactorPending(Ticker { nanos })

    private fun advance(minutes: Long) {
        nanos += Duration.ofMinutes(minutes).toNanos()
    }

    @Test
    fun `a sign-in ticket lasts 10 minutes, however often it is read`() {
        val ticket = SignInTicket(UUID.randomUUID(), 0)
        val id = pending.tickets.add(ticket)

        advance(9)
        assertThat(pending.tickets.get(id)).isSameAs(ticket)
        advance(2)
        assertThat(pending.tickets.get(id)).isNull()
        assertThat(pending.tickets.get(null)).isNull()
    }

    @Test
    fun `an app setup lasts 30 minutes and can be removed`() {
        val setup = AppSetup(UUID.randomUUID(), 0, ByteArray(20))
        val id = pending.appSetups.add(setup)
        val other = pending.appSetups.add(setup)
        pending.appSetups.remove(other)

        advance(29)
        assertThat(pending.appSetups.get(id)).isSameAs(setup)
        assertThat(pending.appSetups.get(other)).isNull()
        advance(2)
        assertThat(pending.appSetups.get(id)).isNull()
    }
}
