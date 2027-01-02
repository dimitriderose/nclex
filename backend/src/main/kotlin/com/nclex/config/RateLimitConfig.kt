package com.nclex.config

import com.github.benmanes.caffeine.cache.Cache
import com.github.benmanes.caffeine.cache.Caffeine
import com.github.benmanes.caffeine.cache.Ticker
import io.github.bucket4j.Bandwidth
import io.github.bucket4j.Bucket
import org.springframework.beans.factory.annotation.Value
import org.springframework.stereotype.Service
import java.time.Duration

private const val MAX_BUCKETS = 100_000L

/** Claude calls that background work leaves the student, for case studies and Voice. */
const val CLAUDE_CALLS_KEPT_FROM_BACKGROUND = 20

@Service
class RateLimitService(
    @Value("\${nclex.rate-limit.login.capacity}") private val loginCapacity: Long,
    @Value("\${nclex.rate-limit.login.refill-minutes}") private val loginRefillMinutes: Long,
    @Value("\${nclex.rate-limit.register.capacity}") private val registerCapacity: Long,
    @Value("\${nclex.rate-limit.register.refill-minutes}") private val registerRefillMinutes: Long,
    @Value("\${nclex.rate-limit.claude.capacity}") private val claudeCapacity: Long,
    @Value("\${nclex.rate-limit.claude.refill-minutes}") private val claudeRefillMinutes: Long,
    @Value("\${nclex.rate-limit.forgot-password.capacity}") private val forgotPasswordCapacity: Long,
    @Value("\${nclex.rate-limit.forgot-password.refill-minutes}") private val forgotPasswordRefillMinutes: Long,
    @Value("\${nclex.rate-limit.password-check.capacity}") private val passwordCheckCapacity: Long,
    @Value("\${nclex.rate-limit.password-check.refill-minutes}") private val passwordCheckRefillMinutes: Long,
    @Value("\${nclex.rate-limit.flashcard.capacity}") private val flashcardCapacity: Long,
    @Value("\${nclex.rate-limit.flashcard.refill-minutes}") private val flashcardRefillMinutes: Long,
    @Value("\${nclex.rate-limit.passkey-login.capacity}") private val passkeyLoginCapacity: Long,
    @Value("\${nclex.rate-limit.passkey-login.refill-minutes}") private val passkeyLoginRefillMinutes: Long,
    @Value("\${nclex.rate-limit.passkey-options.capacity}") private val passkeyOptionsCapacity: Long,
    @Value("\${nclex.rate-limit.passkey-options.refill-minutes}") private val passkeyOptionsRefillMinutes: Long,
    @Value("\${nclex.rate-limit.speech.capacity}") private val speechCapacity: Long,
    @Value("\${nclex.rate-limit.speech.refill-minutes}") private val speechRefillMinutes: Long,
    @Value("\${nclex.rate-limit.export.capacity}") private val exportCapacity: Long,
    @Value("\${nclex.rate-limit.export.refill-minutes}") private val exportRefillMinutes: Long,
    @Value("\${nclex.rate-limit.second-step.capacity}") private val secondStepCapacity: Long,
    @Value("\${nclex.rate-limit.second-step.refill-minutes}") private val secondStepRefillMinutes: Long,
    @Value("\${nclex.rate-limit.second-step.per-user-capacity}") private val secondStepUserCapacity: Long,
    @Value("\${nclex.rate-limit.client-error.capacity}") private val clientErrorCapacity: Long,
    @Value("\${nclex.rate-limit.client-error.refill-minutes}") private val clientErrorRefillMinutes: Long,
    @Value("\${nclex.rate-limit.error-audit.capacity}") private val errorAuditCapacity: Long,
    @Value("\${nclex.rate-limit.error-audit.refill-minutes}") private val errorAuditRefillMinutes: Long,
    // Nullable so Spring passes nothing; tests supply a fake clock.
    private val ticker: Ticker? = null
) {

    internal val loginBuckets = bucketCache(loginRefillMinutes)
    internal val registerBuckets = bucketCache(registerRefillMinutes)
    internal val claudeBuckets = bucketCache(claudeRefillMinutes)
    private val claudeRefundBuckets = bucketCache(claudeRefillMinutes)
    internal val forgotPasswordIpBuckets = bucketCache(forgotPasswordRefillMinutes)
    internal val forgotPasswordEmailBuckets = bucketCache(forgotPasswordRefillMinutes)
    internal val passwordCheckBuckets = bucketCache(passwordCheckRefillMinutes)
    internal val flashcardBuckets = bucketCache(flashcardRefillMinutes)
    internal val passkeyLoginBuckets = bucketCache(passkeyLoginRefillMinutes)
    internal val passkeyOptionsBuckets = bucketCache(passkeyOptionsRefillMinutes)
    internal val speechBuckets = bucketCache(speechRefillMinutes)
    internal val exportBuckets = bucketCache(exportRefillMinutes)
    internal val appCodeFromIpBuckets = bucketCache(secondStepRefillMinutes)
    internal val appCodeBuckets = bucketCache(secondStepRefillMinutes)
    internal val recoveryCodeBuckets = bucketCache(secondStepRefillMinutes)
    internal val secondStepIpBuckets = bucketCache(loginRefillMinutes)
    internal val clientErrorBuckets = bucketCache(clientErrorRefillMinutes)
    internal val errorAuditBuckets = bucketCache(errorAuditRefillMinutes)

    fun tryConsumeLogin(ip: String): Boolean =
        tryConsume(loginBuckets, ip, loginCapacity, loginRefillMinutes)

    /*
     * Second step limits count wrong tries only: one is taken before a code is checked, and given
     * back if it was right.
     */

    /** App codes: a limit for the student from one address, and a higher one from all of them. */
    fun tryConsumeAppCode(userId: String, ip: String): Boolean {
        val fromIp = "$userId $ip"
        if (!tryConsume(appCodeFromIpBuckets, fromIp, secondStepCapacity, secondStepRefillMinutes)) return false
        if (tryConsume(appCodeBuckets, userId, secondStepUserCapacity, secondStepRefillMinutes)) return true
        giveBack(appCodeFromIpBuckets, fromIp)
        return false
    }

    fun refundAppCode(userId: String, ip: String) {
        giveBack(appCodeFromIpBuckets, "$userId $ip")
        giveBack(appCodeBuckets, userId)
    }

    // Only per address, so that nobody who has just the password can block the owner's codes.
    fun tryConsumeRecoveryCode(userId: String, ip: String): Boolean =
        tryConsume(recoveryCodeBuckets, "$userId $ip", secondStepCapacity, secondStepRefillMinutes)

    fun refundRecoveryCode(userId: String, ip: String) = giveBack(recoveryCodeBuckets, "$userId $ip")

    // The login limit, counted apart so that the password and the code don't share one allowance.
    fun tryConsumeSecondStepIp(ip: String): Boolean =
        tryConsume(secondStepIpBuckets, ip, loginCapacity, loginRefillMinutes)

    fun refundSecondStepIp(ip: String) = giveBack(secondStepIpBuckets, ip)

    fun tryConsumeRegister(ip: String): Boolean =
        tryConsume(registerBuckets, ip, registerCapacity, registerRefillMinutes)

    fun tryConsumeClaude(userId: String): Boolean =
        tryConsume(claudeBuckets, userId, claudeCapacity, claudeRefillMinutes)

    /** For work the student didn't ask for. Not atomic: a race can dip into what is kept by a call or so. */
    fun tryConsumeBackgroundClaude(userId: String): Boolean =
        tryConsume(claudeBuckets, userId, claudeCapacity, claudeRefillMinutes, CLAUDE_CALLS_KEPT_FROM_BACKGROUND)

    /**
     * Gives back a call that Claude never served. The bucket never goes above its capacity, and
     * refunds have a limit of their own, or nothing would stop repeated calls while Claude is down.
     */
    fun refundClaude(userId: String) {
        if (!tryConsume(claudeRefundBuckets, userId, claudeCapacity, claudeRefillMinutes)) return
        // A bucket that has been dropped is full anyway.
        claudeBuckets.getIfPresent(userId)?.addTokens(1)
    }

    fun tryConsumeForgotPasswordIp(ip: String): Boolean =
        tryConsume(forgotPasswordIpBuckets, ip, forgotPasswordCapacity, forgotPasswordRefillMinutes)

    fun tryConsumeForgotPasswordEmail(email: String): Boolean =
        tryConsume(forgotPasswordEmailBuckets, email, forgotPasswordCapacity, forgotPasswordRefillMinutes)

    fun tryConsumePasswordCheck(userId: String): Boolean =
        tryConsume(passwordCheckBuckets, userId, passwordCheckCapacity, passwordCheckRefillMinutes)

    // Separate from the Claude bucket, which background question fetching can use up.
    fun tryConsumeFlashcard(userId: String): Boolean =
        tryConsume(flashcardBuckets, userId, flashcardCapacity, flashcardRefillMinutes)

    fun tryConsumePasskeyLogin(ip: String): Boolean =
        tryConsume(passkeyLoginBuckets, ip, passkeyLoginCapacity, passkeyLoginRefillMinutes)

    fun tryConsumePasskeyOptions(ip: String): Boolean =
        tryConsume(passkeyOptionsBuckets, ip, passkeyOptionsCapacity, passkeyOptionsRefillMinutes)

    fun tryConsumeSpeech(userId: String): Boolean =
        tryConsume(speechBuckets, userId, speechCapacity, speechRefillMinutes)

    fun tryConsumeExport(userId: String): Boolean =
        tryConsume(exportBuckets, userId, exportCapacity, exportRefillMinutes)

    fun tryConsumeClientError(ip: String): Boolean =
        tryConsume(clientErrorBuckets, ip, clientErrorCapacity, clientErrorRefillMinutes)

    /** For an audit row about a failed request: how many more [key] may have now, or null if none, this one included. */
    fun takeErrorAudit(key: String): Long? =
        if (tryConsume(errorAuditBuckets, key, errorAuditCapacity, errorAuditRefillMinutes)) {
            errorAuditBuckets.getIfPresent(key)?.availableTokens ?: 0
        } else null

    // A bucket that has been dropped is full anyway, and none goes above its capacity.
    private fun giveBack(buckets: Cache<String, Bucket>, key: String) {
        buckets.getIfPresent(key)?.addTokens(1)
    }

    // A bucket idle for a whole refill window is full again, so dropping it changes nothing.
    // The size cap bounds memory when callers send endless new keys.
    private fun bucketCache(refillMinutes: Long): Cache<String, Bucket> =
        Caffeine.newBuilder()
            .expireAfterAccess(Duration.ofMinutes(refillMinutes))
            .maximumSize(MAX_BUCKETS)
            .ticker(ticker ?: Ticker.systemTicker())
            .build()

    private fun tryConsume(
        buckets: Cache<String, Bucket>,
        key: String,
        capacity: Long,
        refillMinutes: Long,
        keep: Int = 0
    ): Boolean {
        val bucket = buckets.get(key) {
            Bucket.builder()
                .addLimit(Bandwidth.simple(capacity, Duration.ofMinutes(refillMinutes)))
                .build()
        }
        return (keep == 0 || bucket.availableTokens > keep) && bucket.tryConsume(1)
    }
}
