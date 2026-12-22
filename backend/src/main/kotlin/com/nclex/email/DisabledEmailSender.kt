package com.nclex.email

import org.slf4j.LoggerFactory

class DisabledEmailSender : EmailSender {
    private val logger = LoggerFactory.getLogger(javaClass)

    override val available = false

    override fun send(to: String, subject: String, text: String) {
        logger.warn("Email is not configured; nothing was sent ({})", subject)
    }
}
