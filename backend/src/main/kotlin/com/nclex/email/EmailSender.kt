package com.nclex.email

interface EmailSender {
    /** False when no email provider is configured. */
    val available: Boolean

    /** Sends a plain-text message, throwing if the provider does not accept it. */
    fun send(to: String, subject: String, text: String)
}
