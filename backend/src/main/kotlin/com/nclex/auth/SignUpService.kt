package com.nclex.auth

import com.nclex.exception.SignUpLinkException
import com.nclex.repository.SignUpCodeRepository
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.context.event.ApplicationReadyEvent
import org.springframework.context.event.EventListener
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Propagation
import org.springframework.transaction.annotation.Transactional
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

private const val CODE_BYTES = 32

/**
 * Who may sign up when `nclex.signup.approval-required` is on: someone with the current link,
 * whose account then waits for an admin. That includes the first account: on a public server
 * anyone could otherwise take it. Whoever runs the server reads the first code from the database.
 * The code is a secret and is never logged.
 */
@Service
class SignUpService(
    private val codes: SignUpCodeRepository,
    @Value("\${nclex.signup.approval-required}") val approvalRequired: Boolean,
    @Value("\${nclex.app.base-url}") private val baseUrl: String
) {
    private val random = SecureRandom()

    /** So that there is a code to read from the database before anyone has signed in. */
    @EventListener(ApplicationReadyEvent::class)
    @Transactional
    fun ensureCodeAtStartup() {
        if (approvalRequired) currentCode()
    }

    /**
     * Refuses a sign-up without the current code, and says whether the new account is approved
     * at once. A refusal doesn't roll back, so that a code made here is kept.
     */
    @Transactional(propagation = Propagation.MANDATORY, noRollbackFor = [SignUpLinkException::class])
    fun admit(code: String?): Boolean {
        if (!approvalRequired) return true
        if (!matches(code, currentCode())) throw SignUpLinkException()
        return false
    }

    /** The link to give out. */
    @Transactional
    fun link(): String = linkTo(currentCode())

    /** The old link stops working. */
    @Transactional
    fun replaceLink(): String {
        val row = codes.lock()
        return linkTo(newCode().also { row.code = it })
    }

    // Made if missing, as on a new install or after a restore has cleared it. Needs a transaction.
    private fun currentCode(): String = codes.currentCode()
        ?: codes.lock().let { row -> row.code ?: newCode().also { row.code = it } }

    // In the fragment, which browsers don't send, so the code stays out of server logs.
    private fun linkTo(code: String) = "${baseUrl.trim().trimEnd('/')}/login#signup=$code"

    private fun newCode(): String =
        Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(CODE_BYTES).also(random::nextBytes))

    // Constant time for a code of the right length, which is no secret.
    private fun matches(given: String?, current: String): Boolean =
        given != null &&
            MessageDigest.isEqual(given.toByteArray(Charsets.UTF_8), current.toByteArray(Charsets.UTF_8))
}
