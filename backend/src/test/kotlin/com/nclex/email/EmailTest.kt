package com.nclex.email

import com.nclex.auth.JwtUtil
import com.sun.net.httpserver.HttpServer
import io.mockk.*
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import org.springframework.mail.SimpleMailMessage
import org.springframework.mail.javamail.JavaMailSender
import org.springframework.web.reactive.function.client.WebClientResponseException
import java.net.InetSocketAddress
import java.time.Instant
import java.util.UUID

class EmailTest {

    private val jwtUtil = JwtUtil("a".repeat(64), 60_000, 60_000)

    private fun choose(from: String = "", resend: String = "", host: String = "", user: String = "") =
        EmailConfig().emailSender(from, resend, host, "", user, "")

    @Test
    fun `the provider follows the configuration`() {
        assertThat(choose()).isInstanceOf(DisabledEmailSender::class.java)
        assertThat(choose(from = "a@b.com", resend = "key", host = "smtp")).isInstanceOf(ResendEmailSender::class.java)
        assertThat(choose(host = "smtp", user = "a@b.com")).isInstanceOf(SmtpEmailSender::class.java)
        assertThatThrownBy { choose(resend = "key") }.hasMessageContaining("EMAIL_FROM")
        assertThatThrownBy { choose(host = "smtp") }.hasMessageContaining("EMAIL_FROM")
        assertThatThrownBy { choose(host = "smtp", user = "apikey") }.hasMessageContaining("EMAIL_FROM")
        assertThatThrownBy { choose(from = "NCLEX Trainer", resend = "key") }.hasMessageContaining("EMAIL_FROM")
        assertThat(choose(from = "a@b.com", host = "smtp", user = "apikey")).isInstanceOf(SmtpEmailSender::class.java)
    }

    @Test
    fun `the disabled sender reports unavailable and sends nothing`() {
        val sender = DisabledEmailSender()
        sender.send("a@b.com", "s", "t")
        assertThat(sender.available).isFalse()
    }

    @Test
    fun `SMTP uses STARTTLS or implicit TLS with timeouts`() {
        val submission = SmtpEmailSender.javaMailSender("smtp", 587, "u", "p").javaMailProperties
        assertThat(submission["mail.smtp.auth"]).isEqualTo("true")
        assertThat(submission["mail.smtp.starttls.required"]).isEqualTo("true")
        listOf("connectiontimeout", "timeout", "writetimeout").forEach {
            assertThat(submission["mail.smtp.$it"]).isEqualTo("10000")
        }
        val implicit = SmtpEmailSender.javaMailSender("smtp", 465, "", "").javaMailProperties
        assertThat(implicit["mail.smtp.ssl.enable"]).isEqualTo("true")
        assertThat(implicit["mail.smtp.starttls.enable"]).isNull()
    }

    @Test
    fun `SMTP sends a plain-text message`() {
        val mailSender: JavaMailSender = mockk()
        val message = slot<SimpleMailMessage>()
        every { mailSender.send(capture(message)) } just Runs

        SmtpEmailSender(mailSender, "from@b.com").send("to@b.com", "Subject", "Body")

        assertThat(message.captured.from).isEqualTo("from@b.com")
        assertThat(message.captured.to).containsExactly("to@b.com")
        assertThat(message.captured.text).isEqualTo("Body")
    }

    @Test
    fun `Resend posts JSON with the key and fails on an error status`() {
        var authorization: String? = null
        var body = ""
        var status = 200
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/emails") {
            authorization = it.requestHeaders.getFirst("Authorization")
            body = it.requestBody.readBytes().decodeToString()
            it.sendResponseHeaders(status, -1)
            it.close()
        }
        server.start()
        try {
            val sender = ResendEmailSender("key", "from@b.com", apiUrl = "http://127.0.0.1:${server.address.port}/emails")

            sender.send("to@b.com", "Subject", "Body")
            assertThat(authorization).isEqualTo("Bearer key")
            assertThat(body).contains("\"from\":\"from@b.com\"", "\"to\":\"to@b.com\"", "\"text\":\"Body\"")

            status = 422
            assertThatThrownBy { sender.send("to@b.com", "Subject", "Body") }
                .isInstanceOf(WebClientResponseException::class.java)
        } finally {
            server.stop(0)
        }
    }

    @Test
    fun `account emails build fragment links from the base URL`() {
        val sender: EmailSender = mockk(relaxUnitFun = true)
        val bodies = mutableListOf<String>()
        every { sender.send(any(), any(), capture(bodies)) } just Runs
        every { sender.available } returns true
        val emails = AccountEmails(sender, jwtUtil, "https://app.example.com/", "admin@b.com")
        val userId = UUID.randomUUID()

        emails.sendPasswordReset(userId, "a@b.com", 1)
        emails.sendDeletionConfirmation(userId, "a@b.com", Instant.parse("2099-01-21T00:00:00Z"))
        emails.sendDeletionFailureAlert(listOf(userId))

        assertThat(emails.available).isTrue()
        assertThat(bodies[0]).contains("https://app.example.com/reset-password#token=")
        assertThat(bodies[1]).contains("January 21, 2099", "https://app.example.com/cancel-deletion#token=")
        assertThat(bodies[2]).contains(userId.toString())
    }

    @Test
    fun `a failed send is swallowed and no alert goes without an admin address`() {
        val sender: EmailSender = mockk()
        every { sender.send(any(), any(), any()) } throws IllegalStateException("a@b.com rejected")
        val emails = AccountEmails(sender, jwtUtil, "http://localhost:3000", "")

        emails.sendPasswordReset(UUID.randomUUID(), "a@b.com", 1)
        emails.sendDeletionFailureAlert(listOf(UUID.randomUUID()))

        verify(exactly = 1) { sender.send(any(), any(), any()) }
    }

    @Test
    fun `the email change notice goes to the old address only when email is set up`() {
        val sender = mockk<EmailSender>(relaxed = true)
        val emails = AccountEmails(sender, JwtUtil("a".repeat(64), 60_000, 60_000), "http://localhost:3000", "")

        every { sender.available } returns false
        emails.sendEmailChanged(UUID.randomUUID(), "old@b.com")
        verify(exactly = 0) { sender.send(any(), any(), any()) }

        every { sender.available } returns true
        emails.sendEmailChanged(UUID.randomUUID(), "old@b.com")
        verify { sender.send("old@b.com", "Your NCLEX Trainer email address was changed", any()) }
    }

    @Test
    fun `the two-factor notice goes to the owner only when email is set up`() {
        val sender = mockk<EmailSender>(relaxed = true)
        val emails = AccountEmails(sender, JwtUtil("a".repeat(64), 60_000, 60_000), "http://localhost:3000", "")

        every { sender.available } returns false
        emails.sendTwoFactorSetUp(UUID.randomUUID(), "a@b.com")
        verify(exactly = 0) { sender.send(any(), any(), any()) }

        every { sender.available } returns true
        emails.sendTwoFactorSetUp(UUID.randomUUID(), "a@b.com")
        verify {
            sender.send(
                "a@b.com", "Two-factor sign-in was set up for your NCLEX Trainer account",
                match { "If this wasn't you, ask whoever runs the app to reset it." in it }
            )
        }
    }

    @Test
    fun `notices of weaker sign-in go to the owner only when email is set up`() {
        val sender = mockk<EmailSender>(relaxed = true)
        val emails = AccountEmails(sender, JwtUtil("a".repeat(64), 60_000, 60_000), "http://localhost:3000", "")
        val notices = listOf(
            emails::sendTwoFactorTurnedOff to "Two-factor sign-in was turned off for your NCLEX Trainer account",
            emails::sendAuthenticatorChanged to "The authenticator app for your NCLEX Trainer account was changed",
            emails::sendRecoveryCodesReplaced to "New recovery codes were made for your NCLEX Trainer account"
        )

        every { sender.available } returns false
        notices.forEach { (send, _) -> send(UUID.randomUUID(), "a@b.com") }
        verify(exactly = 0) { sender.send(any(), any(), any()) }

        every { sender.available } returns true
        notices.forEach { (send, subject) ->
            send(UUID.randomUUID(), "a@b.com")
            verify { sender.send("a@b.com", subject, match { "If this wasn't you" in it }) }
        }
    }

    @Test
    fun `the new passkey notice goes to the owner only when email is set up`() {
        val sender = mockk<EmailSender>(relaxed = true)
        val emails = AccountEmails(sender, JwtUtil("a".repeat(64), 60_000, 60_000), "http://localhost:3000", "")

        every { sender.available } returns false
        emails.sendPasskeyAdded(UUID.randomUUID(), "a@b.com")
        verify(exactly = 0) { sender.send(any(), any(), any()) }

        every { sender.available } returns true
        emails.sendPasskeyAdded(UUID.randomUUID(), "a@b.com")
        verify { sender.send("a@b.com", "A passkey was created for your NCLEX Trainer account", match { "Forgot password?" in it && "unless they are your only second step" in it }) }
    }
}
