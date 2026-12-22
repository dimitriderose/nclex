package com.nclex.email

import org.springframework.beans.factory.annotation.Value
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration

@Configuration
class EmailConfig {

    @Bean
    fun emailSender(
        @Value("\${nclex.email.from:}") from: String,
        @Value("\${nclex.email.resend-api-key:}") resendApiKey: String,
        @Value("\${nclex.email.smtp.host:}") smtpHost: String,
        @Value("\${nclex.email.smtp.port:}") smtpPort: String,
        @Value("\${nclex.email.smtp.user:}") smtpUser: String,
        @Value("\${nclex.email.smtp.password:}") smtpPassword: String
    ): EmailSender {
        val sender = from.ifBlank { smtpUser }
        return when {
            resendApiKey.isNotBlank() -> ResendEmailSender(resendApiKey, requireFrom(sender))
            smtpHost.isNotBlank() -> SmtpEmailSender(
                SmtpEmailSender.javaMailSender(smtpHost, smtpPort.ifBlank { "587" }.toInt(), smtpUser, smtpPassword),
                requireFrom(sender)
            )
            else -> DisabledEmailSender()
        }
    }

    private fun requireFrom(from: String): String {
        // SMTP_USER, the fallback, can be a plain login such as "apikey".
        check(from.contains('@')) {
            "An email provider is configured (RESEND_API_KEY or SMTP_HOST) but there is no from address: set EMAIL_FROM"
        }
        return from
    }
}
