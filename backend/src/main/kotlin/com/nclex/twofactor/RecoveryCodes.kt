package com.nclex.twofactor

import com.nclex.model.RecoveryCode
import com.nclex.repository.RecoveryCodeRepository
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder
import org.springframework.stereotype.Component
import java.security.SecureRandom
import java.time.Instant
import java.util.UUID

const val RECOVERY_CODE_COUNT = 10
private const val CODE_LENGTH = 8
// No lookalikes (0 O 1 I), as they are copied by hand.
private const val ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"

/**
 * One-use codes, stored only as bcrypt hashes, so they still work if the JWT secret changes.
 * Call these with the user's row locked.
 */
@Component
class RecoveryCodes(private val codes: RecoveryCodeRepository) {
    private val random = SecureRandom()
    private val encoder = BCryptPasswordEncoder(10)

    /** New codes in place of any older ones. This is the only time they can be read. */
    fun replace(userId: UUID): List<String> {
        delete(userId)
        val made = List(RECOVERY_CODE_COUNT) { newCode() }
        codes.saveAll(made.map { RecoveryCode(userId = userId, codeHash = encoder.encode(it)) })
        return made.map { "${it.take(4)}-${it.drop(4)}" }
    }

    /** Whether [typed] is an unused code, which is then used up. */
    fun use(userId: UUID, typed: String): Boolean {
        val match = find(userId, typed) ?: return false
        match.usedAt = Instant.now()
        codes.save(match)
        return true
    }

    /** Whether [typed] is an unused code, leaving it unused. */
    fun isUnused(userId: UUID, typed: String): Boolean = find(userId, typed) != null

    private fun find(userId: UUID, typed: String): RecoveryCode? {
        val code = typed.uppercase().filterNot { it.isWhitespace() || it.category == CharCategory.DASH_PUNCTUATION }
        if (code.length != CODE_LENGTH) return null
        return codes.findByUserIdAndUsedAtIsNull(userId).find { encoder.matches(code, it.codeHash) }
    }

    fun left(userId: UUID): Int = codes.countByUserIdAndUsedAtIsNull(userId).toInt()

    fun delete(userId: UUID) = codes.deleteByUserId(userId)

    private fun newCode(): String = String(CharArray(CODE_LENGTH) { ALPHABET[random.nextInt(ALPHABET.length)] })
}
