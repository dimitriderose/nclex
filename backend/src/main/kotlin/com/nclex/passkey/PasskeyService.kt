package com.nclex.passkey

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.account.hasHiddenCharacters
import com.nclex.account.showsNothing
import com.nclex.auth.AuthService
import com.nclex.exception.ConflictException
import com.nclex.exception.NotFoundException
import com.nclex.exception.UnauthorizedException
import com.nclex.exception.UnknownPasskeyException
import com.nclex.exception.ValidationException
import com.nclex.model.User
import com.nclex.model.WebAuthnCredential
import com.nclex.repository.UserRepository
import com.nclex.repository.WebAuthnCredentialRepository
import com.nclex.twofactor.AuthenticatorApp
import com.nclex.twofactor.OWN_TWO_FACTOR_RESET
import com.nclex.twofactor.TwoFactorReset
import com.yubico.webauthn.AssertionRequest
import com.yubico.webauthn.AssertionResult
import com.yubico.webauthn.FinishAssertionOptions
import com.yubico.webauthn.FinishRegistrationOptions
import com.yubico.webauthn.RegistrationResult
import com.yubico.webauthn.RelyingParty
import com.yubico.webauthn.StartAssertionOptions
import com.yubico.webauthn.StartRegistrationOptions
import com.yubico.webauthn.data.AuthenticatorSelectionCriteria
import com.yubico.webauthn.data.PublicKeyCredential
import com.yubico.webauthn.data.ResidentKeyRequirement
import com.yubico.webauthn.data.UserIdentity
import com.yubico.webauthn.data.UserVerificationRequirement
import org.springframework.dao.DataAccessException
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.data.repository.findByIdOrNull
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.util.UUID

const val MAX_PASSKEYS = 10
private const val MAX_LABEL_LENGTH = 60
private const val DEFAULT_LABEL = "Passkey"
// The longest WebAuthn allows; much longer would not fit the database index.
private const val MAX_CREDENTIAL_ID_BYTES = 1023
private const val WRONG_PASSWORD = "Current password is incorrect"
private const val TOO_MANY = "You can have up to $MAX_PASSKEYS passkeys. Delete one to create another."
private const val ONLY_SECOND_STEP =
    "This is your only second step. Set up an authenticator app or create another passkey first."
private const val NOT_ADDED = "Couldn't create a passkey. Please try again."
// One message for every failure, so it says nothing about which check it was.
private const val SIGN_IN_FAILED = "Could not sign in with that passkey."

data class RevokedPasskeys(val count: Int, val twoFactorReset: Boolean)

data class CeremonyOptions(val ceremonyId: String, val publicKey: JsonNode)

/** As an admin sees one. */
data class PasskeyDto(val id: UUID, val label: String, val createdAt: Instant, val lastUsedAt: Instant?) {
    companion object {
        fun from(credential: WebAuthnCredential) = PasskeyDto(
            credential.id,
            credential.deviceName ?: DEFAULT_LABEL,
            credential.createdAt,
            credential.lastUsedAt
        )
    }
}

/** The student's own, with the [credentialId] their device knows it by, to say when it is deleted. */
data class OwnPasskeyDto(
    val id: UUID,
    val label: String,
    val createdAt: Instant,
    val lastUsedAt: Instant?,
    val credentialId: String
) {
    companion object {
        fun from(credential: WebAuthnCredential) = OwnPasskeyDto(
            credential.id,
            credential.deviceName ?: DEFAULT_LABEL,
            credential.createdAt,
            credential.lastUsedAt,
            credential.credentialId
        )
    }
}

/** [email] is where the notice of the new passkey goes. */
data class AddedPasskey(val passkey: OwnPasskeyDto, val email: String)

/**
 * Passkeys: adding, listing and removing them, and signing in with one. Changes lock the user
 * row first, as AccountService does. Nothing about credentials or challenges is logged.
 */
@Service
class PasskeyService(
    private val relyingParty: RelyingParty,
    private val ceremonies: CeremonyStore,
    private val credentials: WebAuthnCredentialRepository,
    private val users: UserRepository,
    private val authService: AuthService,
    private val objectMapper: ObjectMapper,
    private val twoFactorReset: TwoFactorReset,
    private val app: AuthenticatorApp,
    private val factorPasskeys: FactorPasskeys
) {

    fun list(userId: UUID): List<OwnPasskeyDto> =
        credentials.findByUserIdOrderByCreatedAt(userId).map(OwnPasskeyDto::from)

    /** Needs the password: a passkey added from a stolen session would outlive it. */
    fun startRegistration(userId: UUID, currentPassword: String, label: String?): CeremonyOptions {
        // Refused now: after the ceremony the device would be left holding a passkey that doesn't work.
        cleanLabel(label)
        val user = users.findByIdOrNull(userId) ?: throw UnauthorizedException()
        if (!authService.passwordMatches(currentPassword, user)) {
            throw ValidationException(WRONG_PASSWORD)
        }
        requireRoom(userId)

        val options = relyingParty.startRegistration(
            StartRegistrationOptions.builder()
                .user(
                    UserIdentity.builder()
                        .name(user.email)
                        .displayName(user.displayName ?: user.email)
                        .id(userHandle(user.id))
                        .build()
                )
                // The passkey alone signs the student in: it must name the account and check who holds it.
                .authenticatorSelection(
                    AuthenticatorSelectionCriteria.builder()
                        .residentKey(ResidentKeyRequirement.REQUIRED)
                        .userVerification(UserVerificationRequirement.REQUIRED)
                        .build()
                )
                .build()
        )
        val id = ceremonies.add(PendingRegistration(user.id, user.tokenVersion, options))
        return CeremonyOptions(id, publicKey(options.toCredentialsCreateJson()))
    }

    @Transactional
    fun finishRegistration(userId: UUID, ceremonyId: String?, credential: JsonNode?, label: String?): AddedPasskey {
        val name = cleanLabel(label)
        val pending = ceremonies.takeRegistration(ceremonyId)?.takeIf { it.userId == userId }
            ?: throw ValidationException("That took too long. Please try again.")
        val user = users.findByIdForUpdate(userId) ?: throw UnauthorizedException()
        if (user.tokenVersion != pending.tokenVersion) throw ValidationException(NOT_ADDED)
        requireRoom(userId)

        val result = verifyRegistration(pending, credential)
        val made = WebAuthnCredential(
            userId = userId,
            credentialId = result.keyId.id.base64Url,
            publicKey = result.publicKeyCose.base64Url,
            signCount = result.signatureCount,
            deviceName = name
        )
        factorPasskeys.mark(made)
        val saved = save(made)
        forgetUnfinishedApp(user)
        return AddedPasskey(OwnPasskeyDto.from(saved), user.email)
    }

    @Transactional
    fun rename(userId: UUID, passkeyId: UUID, label: String?): OwnPasskeyDto {
        val credential = lockOwned(userId, passkeyId)
        credential.deviceName = cleanLabel(label)
        return OwnPasskeyDto.from(credentials.save(credential))
    }

    // Every account has a password, so only the second step can be lost here.
    @Transactional
    fun remove(userId: UUID, passkeyId: UUID) {
        val user = users.findByIdForUpdate(userId) ?: throw UnauthorizedException()
        val credential = owned(userId, passkeyId)
        if (user.twoFactorAt != null && !app.worksFor(user) && factorPasskeys.counts(credential) &&
            factorPasskeys.count(userId) <= 1
        ) {
            throw ConflictException(ONLY_SECOND_STEP)
        }
        credentials.delete(credential)
    }

    /** For an admin. */
    fun listOf(userId: UUID): List<PasskeyDto> {
        if (!users.existsById(userId)) throw NotFoundException("User not found: $userId")
        return credentials.findByUserIdOrderByCreatedAt(userId).map(PasskeyDto::from)
    }

    /**
     * For an admin, as after a lost device, which may well be signed in too. Without an app there
     * would be no second step left, so two-factor sign-in is then set up afresh.
     */
    @Transactional
    fun revokeAll(userId: UUID, adminId: UUID): RevokedPasskeys {
        val user = users.findByIdForUpdate(userId) ?: throw NotFoundException("User not found: $userId")
        val reset = user.twoFactorAt != null && !app.worksFor(user)
        // As with the reset in Admin: it would leave the admin with only a password.
        if (reset && userId == adminId) throw ValidationException(OWN_TWO_FACTOR_RESET)
        val count = credentials.deleteByUserId(userId)
        if (reset) twoFactorReset.clear(user)
        user.tokenVersion++
        user.updatedAt = Instant.now()
        authService.deleteAllRefreshTokens(userId)
        users.save(user)
        return RevokedPasskeys(count, reset)
    }

    fun startSignIn(): CeremonyOptions {
        // No username: the passkey says whose it is.
        val request = relyingParty.startAssertion(
            StartAssertionOptions.builder().userVerification(UserVerificationRequirement.REQUIRED).build()
        )
        val id = ceremonies.add(request)
        return CeremonyOptions(id, publicKey(request.toCredentialsGetJson()))
    }

    /** The student the passkey belongs to, if it proves genuine and they may sign in. */
    @Transactional
    fun signIn(ceremonyId: String?, credential: JsonNode?): User {
        val request = ceremonies.takeSignIn(ceremonyId) ?: throw UnauthorizedException(SIGN_IN_FAILED)
        // A JSON null parses to null rather than failing, hence the check.
        val response = verified { checkNotNull(PublicKeyCredential.parseAssertionResponseJson(json(credential))) }
        // Checked against the stored ids alone: the app has the device drop a passkey refused this way.
        // Not loaded: the read after the lock would get this same copy back, stale.
        if (!credentials.existsByCredentialId(response.id.base64Url)) throw UnknownPasskeyException()
        // Locked before the stored counter is read, so two uses of it cannot both pass.
        val user = response.response.userHandle.map { userIdOf(it) }.orElse(null)
            ?.let { users.findByIdForUpdate(it) }
            ?: throw UnauthorizedException(SIGN_IN_FAILED)

        val result = verifyAssertion(request) {
            relyingParty.finishAssertion(FinishAssertionOptions.builder().request(request).response(response).build())
        }
        authService.requireMaySignIn(user)
        recordUse(result)
        forgetUnfinishedApp(user)
        return user
    }

    /**
     * Whether the answer to sign-in options comes from one of [userId]'s own passkeys. No session
     * comes of it. Call within a transaction, with the user's row locked.
     */
    fun proves(userId: UUID, ceremonyId: String?, credential: JsonNode?): Boolean {
        val request = ceremonies.takeSignIn(ceremonyId) ?: return false
        return try {
            val response = verified { checkNotNull(PublicKeyCredential.parseAssertionResponseJson(json(credential))) }
            if (response.response.userHandle.map { userIdOf(it) }.orElse(null) != userId) return false
            val result = verifyAssertion(request) {
                relyingParty.finishAssertion(FinishAssertionOptions.builder().request(request).response(response).build())
            }
            recordUse(result)
            true
        } catch (e: UnauthorizedException) {
            false
        }
    }

    // An app confirmed in a setup that was never finished must not turn into a second step later,
    // when its owner may no longer have it.
    private fun forgetUnfinishedApp(user: User) {
        if (user.twoFactorAt != null || user.totpSecret == null) return
        user.totpSecret = null
        user.totpEnabledAt = null
        user.totpLastStep = null
        users.save(user)
    }

    private fun verifyRegistration(pending: PendingRegistration, credential: JsonNode?): RegistrationResult {
        val result = try {
            relyingParty.finishRegistration(
                FinishRegistrationOptions.builder()
                    .request(pending.options)
                    .response(PublicKeyCredential.parseRegistrationResponseJson(json(credential)))
                    .build()
            )
        } catch (e: DataAccessException) {
            throw e
        } catch (e: Exception) {
            // The library reports bad input in many ways, not all of them its own.
            throw ValidationException(NOT_ADDED, e)
        }
        if (result.keyId.id.size() > MAX_CREDENTIAL_ID_BYTES) throw ValidationException(NOT_ADDED)
        return result
    }

    private fun verifyAssertion(request: AssertionRequest, finish: () -> AssertionResult): AssertionResult {
        val result = verified(finish)
        if (!result.isSuccess || !result.isUserVerified) throw UnauthorizedException(SIGN_IN_FAILED)
        return result
    }

    // A database failure is ours, not a bad passkey, so it is not reported as one.
    private fun <T> verified(check: () -> T): T =
        try {
            check()
        } catch (e: DataAccessException) {
            throw e
        } catch (e: Exception) {
            throw UnauthorizedException(SIGN_IN_FAILED, e)
        }

    private fun recordUse(result: AssertionResult) {
        val credential = credentials.findByCredentialId(result.credential.credentialId.base64Url)
            ?: throw UnauthorizedException(SIGN_IN_FAILED)
        credential.signCount = result.signatureCount
        credential.lastUsedAt = Instant.now()
        factorPasskeys.mark(credential)
        credentials.save(credential)
    }

    // Flushed here so that a credential already stored is a refusal, not a failure at commit.
    private fun save(credential: WebAuthnCredential): WebAuthnCredential =
        try {
            credentials.saveAndFlush(credential)
        } catch (e: DataIntegrityViolationException) {
            throw ValidationException(NOT_ADDED, e)
        }

    private fun lockOwned(userId: UUID, passkeyId: UUID): WebAuthnCredential {
        users.findByIdForUpdate(userId) ?: throw UnauthorizedException()
        return owned(userId, passkeyId)
    }

    // Someone else's passkey is as unknown as no passkey.
    private fun owned(userId: UUID, passkeyId: UUID): WebAuthnCredential =
        credentials.findByIdAndUserId(passkeyId, userId) ?: throw NotFoundException("Passkey not found")

    private fun requireRoom(userId: UUID) {
        if (credentials.countByUserId(userId) >= MAX_PASSKEYS) throw ValidationException(TOO_MANY)
    }

    private fun cleanLabel(label: String?): String {
        val name = label?.trim().orEmpty()
        if (showsNothing(name) || name.codePointCount(0, name.length) > MAX_LABEL_LENGTH) {
            throw ValidationException("Passkey name must be 1 to $MAX_LABEL_LENGTH characters")
        }
        if (hasHiddenCharacters(name)) {
            throw ValidationException("Passkey name can't contain hidden or control characters")
        }
        return name
    }

    private fun json(credential: JsonNode?): String = objectMapper.writeValueAsString(credential)

    private fun publicKey(optionsJson: String): JsonNode = objectMapper.readTree(optionsJson).get("publicKey")
}
