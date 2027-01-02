package com.nclex.twofactor

import com.nclex.auth.AuthService
import com.nclex.exception.ConflictException
import com.nclex.exception.UnauthorizedException
import com.nclex.exception.ValidationException
import com.nclex.exception.WrongCodeException
import com.nclex.model.User
import com.nclex.passkey.FactorPasskeys
import com.nclex.repository.UserRepository
import org.springframework.data.repository.findByIdOrNull
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.util.UriUtils
import java.time.Instant
import java.util.UUID

private const val APP_NAME = "NCLEX%20Trainer"
private const val MAX_WRONG_TRIES = 10
private const val WRONG_PASSWORD = "Current password is incorrect"
private const val SETUP_EXPIRED = "That took too long. Please try again."

data class TwoFactorStatus(
    val setUp: Boolean,
    val appSetUpAt: Instant?,
    /** Has a passkey that counts. */
    val passkeyReady: Boolean,
    val recoveryCodesLeft: Int,
    /** Everyone must use it here, so it can't be turned off. */
    val required: Boolean
)

data class AppSetupDetails(val setupId: String, val secret: String, val uri: String)

/** [email] is where a notice of the change goes. */
data class AccountChange(val status: TwoFactorStatus, val email: String)

/** [codes] can be read only now. */
data class NewRecoveryCodes(val codes: List<String>, val email: String, val afterSetup: Boolean)

/** [changed] is false when setup had been finished before. */
data class CompletedSetup(val user: User, val status: TwoFactorStatus, val changed: Boolean)

/** The signed-in student's own two-factor sign-in. Changes lock the user row first. */
@Service
class TwoFactorService(
    private val users: UserRepository,
    private val passkeys: FactorPasskeys,
    private val recoveryCodes: RecoveryCodes,
    private val pending: TwoFactorPending,
    private val totp: Totp,
    private val cipher: SecretCipher,
    private val app: AuthenticatorApp,
    private val policy: TwoFactorPolicy,
    private val confirmation: SecondStepConfirmation,
    private val reset: TwoFactorReset,
    private val authService: AuthService
) {

    fun status(userId: UUID): TwoFactorStatus = statusOf(find(userId))

    /** Needs the password: an app added from a stolen session would outlive it. */
    fun startApp(userId: UUID, currentPassword: String): AppSetupDetails {
        val user = find(userId)
        requirePassword(user, currentPassword)
        val secret = totp.newSecret()
        val id = pending.appSetups.add(AppSetup(user.id, user.tokenVersion, secret))
        val encoded = base32(secret)
        val account = UriUtils.encodePathSegment(user.email, Charsets.UTF_8)
        return AppSetupDetails(id, encoded, "otpauth://totp/$APP_NAME:$account?secret=$encoded&issuer=$APP_NAME")
    }

    /** A code from the app shows that it holds the key, and only then does it replace an older one. */
    @Transactional
    fun confirmApp(userId: UUID, setupId: String?, code: String?): AccountChange {
        val setup = pending.appSetups.get(setupId)?.takeIf { it.userId == userId }
            ?: throw ValidationException(SETUP_EXPIRED)
        val user = lock(userId)
        if (pending.appSetups.get(setupId) == null || user.tokenVersion != setup.tokenVersion) {
            throw ValidationException(SETUP_EXPIRED)
        }
        val step = totp.matchingStep(setup.secret, code.orEmpty())
        if (step == null) {
            if (setup.wrongTries.incrementAndGet() >= MAX_WRONG_TRIES) pending.appSetups.remove(setupId!!)
            throw WrongCodeException()
        }
        pending.appSetups.remove(setupId!!)
        user.totpSecret = cipher.encrypt(setup.secret)
        user.totpEnabledAt = Instant.now()
        user.totpLastStep = step
        user.updatedAt = Instant.now()
        return AccountChange(statusOf(users.save(user)), user.email)
    }

    /** Needs the password: codes made with a stolen session could lock the owner out. */
    @Transactional
    fun newRecoveryCodes(userId: UUID, currentPassword: String): NewRecoveryCodes {
        val user = lock(userId)
        requirePassword(user, currentPassword)
        if (!hasFactor(user)) throw ConflictException("Set up an authenticator app or a passkey first.")
        return NewRecoveryCodes(recoveryCodes.replace(user.id), user.email, afterSetup = user.twoFactorAt != null)
    }

    /**
     * Ends the other sessions, which were made with only a password. The caller starts a new one.
     * [recoveryCode] is one of the codes on screen: without it, someone could finish setup holding
     * codes that another tab has since replaced.
     */
    @Transactional
    fun complete(userId: UUID, recoveryCode: String?): CompletedSetup {
        val user = lock(userId)
        if (user.twoFactorAt != null) return CompletedSetup(user, statusOf(user), changed = false)
        if (!hasFactor(user)) throw ConflictException("Finish setting up two-factor sign-in first.")
        if (!recoveryCodes.isUnused(user.id, recoveryCode.orEmpty())) {
            throw ConflictException("These recovery codes have been replaced. Make new ones and save those.")
        }
        user.twoFactorAt = Instant.now()
        user.updatedAt = Instant.now()
        user.tokenVersion++
        authService.deleteAllRefreshTokens(user.id)
        val saved = users.save(user)
        return CompletedSetup(saved, statusOf(saved), changed = true)
    }

    /** For a student who may choose. Their other sessions and their passkeys stay. */
    @Transactional
    fun turnOff(userId: UUID, proof: SecondStepProof, clientIp: String): AccountChange {
        val user = lock(userId)
        if (policy.required) {
            throw ConflictException("Two-factor sign-in is required here, so it can't be turned off.")
        }
        if (user.twoFactorAt == null) throw ConflictException("Two-factor sign-in isn't set up.")
        confirmation.require(user, proof, clientIp)
        reset.turnOff(user)
        return AccountChange(statusOf(users.save(user)), user.email)
    }

    private fun statusOf(user: User) = TwoFactorStatus(
        setUp = user.twoFactorAt != null,
        appSetUpAt = user.totpEnabledAt.takeIf { app.worksFor(user) },
        passkeyReady = passkeys.exist(user.id),
        recoveryCodesLeft = recoveryCodes.left(user.id),
        required = policy.required
    )

    private fun hasFactor(user: User) =
        app.worksFor(user) || passkeys.exist(user.id)

    private fun requirePassword(user: User, password: String) {
        if (!authService.passwordMatches(password, user)) throw ValidationException(WRONG_PASSWORD)
    }

    private fun find(userId: UUID): User = users.findByIdOrNull(userId) ?: throw UnauthorizedException()

    private fun lock(userId: UUID): User = users.findByIdForUpdate(userId) ?: throw UnauthorizedException()
}
