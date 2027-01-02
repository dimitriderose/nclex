package com.nclex.auth

import com.nclex.exception.SignUpLinkException
import com.nclex.repository.SignUpCodeRepository
import com.nclex.repository.UserRepository
import org.springframework.beans.factory.annotation.Value
import org.springframework.data.repository.findByIdOrNull
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Propagation
import org.springframework.transaction.annotation.Transactional
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

private const val CODE_BYTES = 32

/**
 * Who may sign up when `nclex.signup.approval-required` is on: someone with the current link,
 * whose account then waits for an admin. The code is a secret and is never logged.
 */
@Service
class SignUpService(
    private val codes: SignUpCodeRepository,
    private val users: UserRepository,
    @Value("\${nclex.signup.approval-required}") val approvalRequired: Boolean,
    @Value("\${nclex.app.base-url}") private val baseUrl: String
) {
    private val random = SecureRandom()

    /** Not on a fresh install, which has no admin to ask. */
    fun linkRequired(): Boolean = approvalRequired && users.count() > 0

    /**
     * Refuses a sign-up without the current [code], and says whether the new account is approved
     * at once. Runs in the registration's own transaction, which the first account's lock lasts for.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    fun admit(code: String?): Boolean {
        if (!approvalRequired) return true
        if (users.count() == 0L) {
            // Locked and counted again, so that of two first sign-ups only one skips the link.
            codes.lock()
            if (users.count() == 0L) return true
        }
        if (!matches(code, codes.findByIdOrNull(1)?.code)) throw SignUpLinkException()
        return false
    }

    /** The link to give out, making the first code if there is none. */
    @Transactional
    fun link(): String {
        val row = codes.lock()
        return linkTo(row.code ?: newCode().also { row.code = it })
    }

    /** The old link stops working. */
    @Transactional
    fun replaceLink(): String {
        val row = codes.lock()
        return linkTo(newCode().also { row.code = it })
    }

    // In the fragment, which browsers don't send, so the code stays out of server logs.
    private fun linkTo(code: String) = "${baseUrl.trim().trimEnd('/')}/login#signup=$code"

    private fun newCode(): String =
        Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(CODE_BYTES).also(random::nextBytes))

    // Constant time for a code of the right length, which is no secret.
    private fun matches(given: String?, current: String?): Boolean =
        given != null && current != null &&
            MessageDigest.isEqual(given.toByteArray(Charsets.UTF_8), current.toByteArray(Charsets.UTF_8))
}
