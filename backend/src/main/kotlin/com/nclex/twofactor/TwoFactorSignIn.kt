package com.nclex.twofactor

import com.nclex.auth.AuthService
import com.nclex.config.RateLimitService
import com.nclex.exception.RateLimitException
import com.nclex.exception.SecondStepExpiredException
import com.nclex.exception.WrongCodeException
import com.nclex.model.User
import com.nclex.passkey.FactorPasskeys
import com.nclex.repository.UserRepository
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional

private const val MAX_WRONG_TRIES = 5
internal const val WRONG_RECOVERY_CODE = "That recovery code isn't right, or has been used."

enum class SecondStepMethod { APP, PASSKEY }

/** [methods] is empty when only the recovery codes are left. */
data class SecondStep(val ticket: String, val methods: List<SecondStepMethod>)

private class Limit(val take: (String) -> Boolean, val giveBack: (String) -> Unit)

/** What follows a right password for a student who has set up two-factor sign-in. */
@Service
class TwoFactorSignIn(
    private val pending: TwoFactorPending,
    private val users: UserRepository,
    private val passkeys: FactorPasskeys,
    private val policy: TwoFactorPolicy,
    private val recoveryCodes: RecoveryCodes,
    private val app: AuthenticatorApp,
    private val reset: TwoFactorReset,
    private val authService: AuthService,
    private val rateLimitService: RateLimitService
) {

    fun begin(user: User): SecondStep {
        val methods = listOfNotNull(
            SecondStepMethod.APP.takeIf { app.worksFor(user) },
            SecondStepMethod.PASSKEY.takeIf { passkeys.exist(user.id) }
        )
        return SecondStep(pending.tickets.add(SignInTicket(user.id, user.tokenVersion)), methods)
    }

    @Transactional
    fun withCode(ticket: String?, code: String?, clientIp: String): User {
        val limit = Limit(
            { rateLimitService.tryConsumeAppCode(it, clientIp) },
            { rateLimitService.refundAppCode(it, clientIp) }
        )
        return finish(ticket, limit, { WrongCodeException(userId = it.id) }) { useAppCode(it, code.orEmpty()) }
    }

    @Transactional
    fun withRecoveryCode(ticket: String?, code: String?, clientIp: String): User {
        val limit = Limit(
            { rateLimitService.tryConsumeRecoveryCode(it, clientIp) },
            { rateLimitService.refundRecoveryCode(it, clientIp) }
        )
        return finish(ticket, limit, { WrongCodeException(WRONG_RECOVERY_CODE, it.id) }) { user ->
            recoveryCodes.use(user.id, code.orEmpty()).also { used -> if (used) askForSetupIfNothingLeft(user) }
        }
    }

    private fun finish(
        id: String?,
        limit: Limit,
        refusal: (User) -> WrongCodeException,
        accept: (User) -> Boolean
    ): User {
        val ticket = pending.tickets.get(id) ?: throw SecondStepExpiredException()
        val user = users.findByIdForUpdate(ticket.userId) ?: throw SecondStepExpiredException()
        // Looked up again under the lock: another request may have used it up.
        if (pending.tickets.get(id) == null || user.tokenVersion != ticket.tokenVersion || user.twoFactorAt == null) {
            throw SecondStepExpiredException()
        }
        authService.requireMaySignIn(user)
        if (!limit.take(user.id.toString())) throw RateLimitException("Too many attempts. Try again later.")

        if (!accept(user)) {
            if (ticket.wrongTries.incrementAndGet() >= MAX_WRONG_TRIES) pending.tickets.remove(id!!)
            throw refusal(user)
        }
        limit.giveBack(user.id.toString())
        pending.tickets.remove(id!!)
        return user
    }

    private fun useAppCode(user: User, code: String): Boolean {
        if (!app.accept(user, code)) return false
        users.save(user)
        return true
    }

    // Otherwise the account would be left with codes that run out and no way to get more.
    private fun askForSetupIfNothingLeft(user: User) {
        // Where it is optional there is no setup to send them to, so it stays on with the codes left.
        if (app.worksFor(user) || passkeys.exist(user.id) || !policy.required) return
        reset.turnOff(user)
        users.save(user)
    }
}
