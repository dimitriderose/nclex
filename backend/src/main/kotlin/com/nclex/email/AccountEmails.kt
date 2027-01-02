package com.nclex.email

import com.nclex.account.formatDeletionDate
import com.nclex.auth.JwtUtil
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.scheduling.annotation.Async
import org.springframework.stereotype.Component
import org.springframework.web.reactive.function.client.WebClientResponseException
import java.time.Instant
import java.util.UUID

/**
 * The account emails. Sending is asynchronous so response times do not reveal whether an
 * account exists; call these from another bean, after any transaction has committed.
 */
@Component
class AccountEmails(
    private val emailSender: EmailSender,
    private val jwtUtil: JwtUtil,
    @Value("\${nclex.app.base-url}") private val baseUrl: String,
    @Value("\${nclex.email.admin:}") private val adminEmail: String
) {
    private val logger = LoggerFactory.getLogger(javaClass)

    val available: Boolean
        get() = emailSender.available

    @Async
    fun sendPasswordReset(userId: UUID, email: String, tokenVersion: Int) {
        val link = link("reset-password", jwtUtil.createPasswordResetToken(userId, tokenVersion))
        deliver(
            userId, email, "Reset your NCLEX Trainer password",
            """
            |We received a request to reset your NCLEX Trainer password.
            |
            |Choose a new password here (the link works once and expires in 1 hour):
            |$link
            |
            |If you didn't ask for this, you can ignore this email.
            """.trimMargin()
        )
    }

    /** Tells the old address, so its owner hears of a change they didn't make. */
    @Async
    fun sendEmailChanged(userId: UUID, oldEmail: String) {
        if (!emailSender.available) return
        deliver(
            userId, oldEmail, "Your NCLEX Trainer email address was changed",
            """
            |The email address on your NCLEX Trainer account was changed, so you can no longer sign in with this one.
            |
            |If you didn't make this change, contact the site administrator.
            """.trimMargin()
        )
    }

    /** So that the owner hears of a passkey they didn't create. */
    @Async
    fun sendPasskeyAdded(userId: UUID, email: String) {
        if (!emailSender.available) return
        deliver(
            userId, email, "A passkey was created for your NCLEX Trainer account",
            """
            |A passkey was created for your NCLEX Trainer account. It can be used to sign in without your password.
            |
            |If you didn't create it, reset your password with "Forgot password?" on the sign-in page. That signs out every device and deletes all passkeys, unless they are your only second step for two-factor sign-in. If the new one is still in Settings, delete it there.
            """.trimMargin()
        )
    }

    /** So that the owner hears of a second step they didn't set up. */
    @Async
    fun sendTwoFactorSetUp(userId: UUID, email: String) {
        if (!emailSender.available) return
        deliver(
            userId, email, "Two-factor sign-in was set up for your NCLEX Trainer account",
            """
            |Two-factor sign-in was set up for your NCLEX Trainer account. Signing in with your password now needs a second step.
            |
            |If this wasn't you, ask whoever runs the app to reset it.
            """.trimMargin()
        )
    }

    @Async
    fun sendTwoFactorTurnedOff(userId: UUID, email: String) {
        if (!emailSender.available) return
        deliver(
            userId, email, "Two-factor sign-in was turned off for your NCLEX Trainer account",
            """
            |Two-factor sign-in was turned off for your NCLEX Trainer account. Signing in now needs only your password.
            |
            |If this wasn't you, reset your password with "Forgot password?" on the sign-in page, then set up two-factor sign-in again.
            """.trimMargin()
        )
    }

    @Async
    fun sendAuthenticatorChanged(userId: UUID, email: String) {
        if (!emailSender.available) return
        deliver(
            userId, email, "The authenticator app for your NCLEX Trainer account was changed",
            """
            |An authenticator app was set up for your NCLEX Trainer account. Codes from any earlier app no longer work.
            |
            |If this wasn't you, ask whoever runs the app to reset two-factor sign-in.
            """.trimMargin()
        )
    }

    @Async
    fun sendRecoveryCodesReplaced(userId: UUID, email: String) {
        if (!emailSender.available) return
        deliver(
            userId, email, "New recovery codes were made for your NCLEX Trainer account",
            """
            |New recovery codes were made for your NCLEX Trainer account. Any older codes no longer work.
            |
            |If this wasn't you, ask whoever runs the app to reset two-factor sign-in.
            """.trimMargin()
        )
    }

    @Async
    fun sendDeletionConfirmation(userId: UUID, email: String, deletionScheduledAt: Instant) {
        val link = link("cancel-deletion", jwtUtil.createCancelDeletionToken(userId, deletionScheduledAt))
        deliver(
            userId, email, "Your NCLEX Trainer account is scheduled for deletion",
            """
            |Your deletion request was received. Your account will be permanently deleted on ${formatDeletionDate(deletionScheduledAt)}.
            |
            |Changed your mind? Cancel the deletion before then:
            |$link
            """.trimMargin()
        )
    }

    @Async
    fun sendDeletionFailureAlert(failedUserIds: List<UUID>) {
        if (adminEmail.isBlank()) return
        deliver(
            null, adminEmail, "NCLEX Trainer: Account deletion failures — GDPR risk",
            """
            |Deletion job failed for ${failedUserIds.size} user(s).
            |Failed IDs: ${failedUserIds.joinToString()}
            |GDPR risk: investigate and resolve immediately. Check the server logs.
            """.trimMargin()
        )
    }

    private fun link(path: String, token: String) = "${baseUrl.trimEnd('/')}/$path#token=$token"

    private fun deliver(userId: UUID?, to: String, subject: String, text: String) {
        try {
            emailSender.send(to, subject, text)
        } catch (e: Exception) {
            // The exception's message can quote the address, so only its type and status are logged.
            val status = (e as? WebClientResponseException)?.statusCode?.value()
            logger.error(
                "Failed to send email \"{}\" for user {}: {} {}",
                subject, userId, e.javaClass.simpleName, status ?: ""
            )
        }
    }
}
