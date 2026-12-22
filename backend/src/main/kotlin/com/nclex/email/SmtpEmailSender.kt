package com.nclex.email

import org.springframework.mail.SimpleMailMessage
import org.springframework.mail.javamail.JavaMailSender
import org.springframework.mail.javamail.JavaMailSenderImpl

private const val IMPLICIT_TLS_PORT = 465
private const val TIMEOUT_MS = "10000"

class SmtpEmailSender(
    private val mailSender: JavaMailSender,
    private val from: String
) : EmailSender {

    override val available = true

    override fun send(to: String, subject: String, text: String) {
        val message = SimpleMailMessage()
        message.from = from
        message.setTo(to)
        message.subject = subject
        message.text = text
        mailSender.send(message)
    }

    companion object {
        fun javaMailSender(host: String, port: Int, user: String, password: String): JavaMailSenderImpl {
            val sender = JavaMailSenderImpl()
            sender.host = host
            sender.port = port
            sender.username = user.ifBlank { null }
            sender.password = password.ifBlank { null }
            sender.defaultEncoding = "UTF-8"

            val props = sender.javaMailProperties
            props["mail.smtp.auth"] = user.isNotBlank().toString()
            if (port == IMPLICIT_TLS_PORT) {
                props["mail.smtp.ssl.enable"] = "true"
            } else {
                // Required, not just offered: never send credentials or links in clear text.
                props["mail.smtp.starttls.enable"] = "true"
                props["mail.smtp.starttls.required"] = "true"
            }
            props["mail.smtp.connectiontimeout"] = TIMEOUT_MS
            props["mail.smtp.timeout"] = TIMEOUT_MS
            props["mail.smtp.writetimeout"] = TIMEOUT_MS
            return sender
        }
    }
}
