package com.nclex.admin

import com.nclex.account.AccountService
import com.nclex.auth.AuthService
import com.nclex.auth.JwtUtil
import com.nclex.auth.ViewAsToken
import com.nclex.exception.ConflictException
import com.nclex.exception.NotFoundException
import com.nclex.exception.RateLimitException
import com.nclex.exception.ValidationException
import com.nclex.model.AuditLog
import com.nclex.model.User
import com.nclex.model.UserRole
import com.nclex.model.UserStats
import com.nclex.repository.AuditLogRepository
import com.nclex.repository.ExamSessionRepository
import com.nclex.repository.FlaggedQuestionRepository
import com.nclex.repository.RefreshTokenRepository
import com.nclex.repository.UserRepository
import com.nclex.repository.UserStatsRepository
import com.nclex.stats.Progress
import com.nclex.stats.ProgressService
import com.nclex.twofactor.TwoFactorReset
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.security.SecureRandom
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import java.util.UUID

private const val MAX_VIEWS_PER_DAY = 3
private const val MAX_EXAMS = 20
private const val MAX_FLAGS = 50

// No lookalikes (0 O o 1 l I), as it may be read out or copied by hand.
private const val PASSWORD_ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
private const val PASSWORD_LENGTH = 16

/** A new exam date; a null [date] clears it. */
data class ExamDateChange(val date: LocalDate?)

/** [oldEmail] is set only when the address changed. */
data class AdminUserEdit(val user: AdminUserDto, val fieldsChanged: List<String>, val oldEmail: String?)

data class AdminUserStats(
    val user: AdminUserDto,
    val dailyStudyMinutes: Int,
    val progress: Progress,
    val exams: List<AdminExamDto>,
    val flags: AdminFlagsDto
)

data class AdminExamDto(
    val id: UUID,
    val startedAt: Instant,
    val completedAt: Instant?,
    val status: String,
    val answered: Int,
    val correct: Double
)

data class AdminFlagsDto(val counts: Map<String, Int>, val recent: List<AdminFlagDto>)

data class AdminFlagDto(
    val id: UUID,
    val topic: String,
    val category: String,
    val stem: String?,
    val createdAt: Instant
)

/** What an admin does with one student's account. */
@Service
class AdminAccountService(
    private val adminService: AdminService,
    private val accountService: AccountService,
    private val authService: AuthService,
    private val jwtUtil: JwtUtil,
    private val progressService: ProgressService,
    private val userRepository: UserRepository,
    private val userStatsRepository: UserStatsRepository,
    private val refreshTokenRepository: RefreshTokenRepository,
    private val examSessionRepository: ExamSessionRepository,
    private val flaggedQuestionRepository: FlaggedQuestionRepository,
    private val auditLogRepository: AuditLogRepository,
    private val twoFactorReset: TwoFactorReset
) {
    private val random = SecureRandom()

    /** A null argument leaves that value alone. */
    @Transactional
    fun editUser(userId: UUID, newEmail: String?, newExamDate: ExamDateChange?): AdminUserEdit {
        // User before stats, and both locked before anything reads them.
        val user = lock(userId)
        val stats = userStatsRepository.findByUserIdForUpdate(userId)
        val changed = mutableListOf<String>()
        var oldEmail: String? = null

        // An unchanged address is not checked, so one that predates a rule doesn't block the date.
        val email = newEmail?.let(authService::normalizeEmail)
        if (email != null && email != user.email) {
            oldEmail = user.email
            accountService.moveToEmail(user, accountService.validEmail(email))
            // Ends access tokens only: the student's session renews with the new address.
            user.tokenVersion++
            user.updatedAt = Instant.now()
            userRepository.save(user)
            changed += "email"
        }

        if (newExamDate != null && newExamDate.date != stats?.examDate) {
            val examDate = newExamDate.date
            // Yesterday in UTC can still be today where the student is.
            if (examDate != null && examDate < LocalDate.now(ZoneOffset.UTC).minusDays(1)) {
                throw ValidationException("Exam date can't be in the past")
            }
            val updated = stats ?: UserStats(userId = userId)
            updated.examDate = examDate
            updated.updatedAt = Instant.now()
            userStatsRepository.save(updated)
            changed += "examDate"
        }

        return AdminUserEdit(adminService.getUserDetail(userId), changed, oldEmail)
    }

    @Transactional
    fun approve(userId: UUID): AdminUserDto {
        val user = lock(userId)
        if (!user.waitingForApproval) throw ConflictException("This account is already approved")
        user.approvedAt = Instant.now()
        user.updatedAt = Instant.now()
        userRepository.save(user)
        return adminService.getUserDetail(userId)
    }

    /** Deletes the account, unless it has been approved since the admin's list was loaded. */
    @Transactional
    fun decline(userId: UUID) {
        // Locked, as by approve, so that the two can't both go through.
        if (!lock(userId).waitingForApproval) {
            throw ConflictException("This account has already been approved")
        }
        adminService.hardDeleteUser(userId)
    }

    /** Returns the password, which is stored only as its hash. Passkeys are kept. */
    @Transactional
    fun setTemporaryPassword(userId: UUID): String {
        val user = lock(userId)
        val password = String(CharArray(PASSWORD_LENGTH) { PASSWORD_ALPHABET[random.nextInt(PASSWORD_ALPHABET.length)] })
        user.passwordHash = authService.encodePassword(password)
        user.mustChangePassword = true
        user.tokenVersion++
        user.updatedAt = Instant.now()
        refreshTokenRepository.deleteByUserId(userId)
        userRepository.save(user)
        return password
    }

    /** For a student who has lost their second step. They set it up again at their next sign-in. */
    @Transactional
    fun resetTwoFactor(userId: UUID): AdminUserDto {
        val user = lock(userId)
        twoFactorReset.clear(user)
        user.tokenVersion++
        refreshTokenRepository.deleteByUserId(userId)
        userRepository.save(user)
        return adminService.getUserDetail(userId)
    }

    @Transactional(readOnly = true)
    fun getUserStats(userId: UUID, zone: ZoneId): AdminUserStats {
        val user = adminService.getUserDetail(userId)
        val exams = examSessionRepository.findByUserIdOrderByCreatedAtDesc(userId).take(MAX_EXAMS)
        val flags = flaggedQuestionRepository.findByUserId(userId).sortedByDescending { it.createdAt }
        return AdminUserStats(
            user = user,
            dailyStudyMinutes = (userStatsRepository.findByUserId(userId) ?: UserStats(userId = userId)).dailyStudyMinutes,
            progress = progressService.getProgress(userId, zone),
            exams = exams.map {
                AdminExamDto(it.id, it.startedAt, it.completedAt, it.status.name, it.totalQuestions, it.score)
            },
            flags = AdminFlagsDto(
                counts = flags.groupingBy { it.category.name }.eachCount(),
                recent = flags.take(MAX_FLAGS).map {
                    AdminFlagDto(it.id, it.topic, it.category.name, it.question["stem"] as? String, it.createdAt)
                }
            )
        )
    }

    /**
     * Issues a view-as token. The audit row is written here, not through AuditLogger, because the
     * daily limit counts those rows: no token without one.
     */
    @Transactional
    fun startViewAs(userId: UUID, adminId: UUID): Pair<ViewAsToken, User> {
        if (userId == adminId) throw ValidationException("You cannot view as yourself")
        // Makes one admin's requests take turns, so that the limit holds.
        lock(adminId)
        val student = userRepository.findById(userId)
            .orElseThrow { NotFoundException("User not found: $userId") }
        if (student.role == UserRole.ADMIN) throw ValidationException("You cannot view as another admin")

        val today = Instant.now().truncatedTo(ChronoUnit.DAYS)
        val views = auditLogRepository.countByEventTypeAndUserIdAndActorIdAndCreatedAtGreaterThanEqual(
            "ADMIN_IMPERSONATE", userId, adminId, today
        )
        if (views >= MAX_VIEWS_PER_DAY) {
            throw RateLimitException("You can view as this student $MAX_VIEWS_PER_DAY times a day. Try again tomorrow.")
        }

        val token = jwtUtil.createViewAsToken(userId, adminId)
        auditLogRepository.save(
            AuditLog(
                eventType = "ADMIN_IMPERSONATE",
                userId = userId,
                actorId = adminId,
                metadata = mapOf("expiresAt" to token.expiresAt.toString())
            )
        )
        return token to student
    }

    private fun lock(userId: UUID): User =
        userRepository.findByIdForUpdate(userId) ?: throw NotFoundException("User not found: $userId")
}
