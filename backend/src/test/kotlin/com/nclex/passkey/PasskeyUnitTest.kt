package com.nclex.passkey

import com.github.benmanes.caffeine.cache.Ticker
import com.yubico.webauthn.AssertionRequest
import com.yubico.webauthn.data.ByteArray
import io.mockk.mockk
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import java.time.Duration
import java.util.UUID

class PasskeyUnitTest {

    @Test
    fun `the relying party is the public address, written as browsers write an origin`() {
        fun from(url: String) = RelyingPartyAddress.from(url).let { it.id to it.origin }

        assertThat(from("http://localhost:3000")).isEqualTo("localhost" to "http://localhost:3000")
        assertThat(from(" https://Study.Example.com/ ")).isEqualTo("study.example.com" to "https://study.example.com")
        assertThat(from("https://study.example.com:443/app")).isEqualTo("study.example.com" to "https://study.example.com")
        assertThat(from("http://study.example.com:80")).isEqualTo("study.example.com" to "http://study.example.com")
        assertThat(from("https://study.example.com:8443")).isEqualTo("study.example.com" to "https://study.example.com:8443")
        assertThat(from("study.example.com")).isEqualTo("study.example.com" to "https://study.example.com")
    }

    @Test
    fun `a blank or unreadable address still gives a relying party, for localhost`() {
        listOf("", "   ", "https://", "not a url", "https://under_score.example.com").forEach {
            val relyingParty = RelyingPartyConfig().relyingParty(it, mockk())

            assertThat(relyingParty.identity.id).isEqualTo("localhost")
            assertThat(relyingParty.origins).containsExactly("http://localhost:3000")
        }
    }

    @Test
    fun `a ceremony is handed out once, and a registration expires after five minutes`() {
        var nanos = 0L
        val store = CeremonyStore(Ticker { nanos })
        val registration = PendingRegistration(UUID.randomUUID(), 0, mockk())

        val first = store.add(registration)
        assertThat(store.takeSignIn(first)).isNull() // a registration is no sign-in
        assertThat(store.takeRegistration(first)).isEqualTo(registration)
        assertThat(store.takeRegistration(first)).isNull()
        assertThat(store.takeRegistration(null)).isNull()

        val second = store.add(registration)
        val third = store.add(registration)
        nanos = Duration.ofMinutes(4).toNanos()
        assertThat(store.takeRegistration(second)).isNotNull()
        nanos = Duration.ofMinutes(5).toNanos() + 1
        assertThat(store.takeRegistration(third)).isNull()
    }

    @Test
    fun `a sign-in waits thirty minutes, for passkey autofill, and still answers only once`() {
        var nanos = 0L
        val store = CeremonyStore(Ticker { nanos })
        val first = store.add(mockk<AssertionRequest>())
        val second = store.add(mockk<AssertionRequest>())

        nanos = Duration.ofMinutes(30).toNanos() - 1
        assertThat(store.takeSignIn(first)).isNotNull()
        assertThat(store.takeSignIn(first)).isNull()
        nanos = Duration.ofMinutes(30).toNanos() + 1
        assertThat(store.takeSignIn(second)).isNull()
    }

    @Test
    fun `a user handle is the account id and nothing else`() {
        val id = UUID.randomUUID()

        assertThat(userHandle(id).size()).isEqualTo(16)
        assertThat(userIdOf(userHandle(id))).isEqualTo(id)
        assertThat(userIdOf(ByteArray(kotlin.ByteArray(8)))).isNull()
    }
}
