package com.nclex.admin

import com.nclex.account.AccountService
import com.nclex.auth.AuthService
import com.nclex.auth.JwtUtil
import com.nclex.exception.ConflictException
import com.nclex.exception.NotFoundException
import com.nclex.exception.RateLimitException
import com.nclex.exception.ValidationException
import com.nclex.model.User
import com.nclex.model.UserStats
import com.nclex.repository.*
import com.nclex.stats.ProgressService
import io.mockk.*
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.UUID

class AdminAccountServiceTest {

    private val adminService: AdminService = mockk()
    private val accountService: AccountService = mockk()
    private val authService = AuthService(mockk(), mockk(), mockk(), mockk(), 1000)
    private val userRepository: UserRepository = mockk(relaxed = true)
    private val userStatsRepository: UserStatsRepository = mockk(relaxed = true)
    private val refreshTokenRepository: RefreshTokenRepository = mockk(relaxed = true)
    private val auditLogRepository: AuditLogRepository = mockk(relaxed = true)
    private val progressService: ProgressService = mockk()
    private val service = AdminAccountService(
        adminService, accountService, authService,
        JwtUtil("a".repeat(64), 1000, 1000),
        progressService, userRepository, userStatsRepository, refreshTokenRepository,
        mockk(), mockk(), auditLogRepository, mockk()
    )

    private val user = User(email = "old@test.com", passwordHash = "hash")

    @BeforeEach
    fun setUp() {
        every { userRepository.save(any()) } answers { firstArg() }
        every { userRepository.findByIdForUpdate(any()) } returns null
        every { userRepository.findByIdForUpdate(user.id) } returns user
        every { adminService.getUserDetail(user.id) } returns mockk()
        every { userStatsRepository.findByUserIdForUpdate(user.id) } returns null
    }

    @Test
    fun `approving a waiting account stamps it once`() {
        user.approvedAt = null

        service.approve(user.id)

        assertThat(user.approvedAt).isNotNull()
        verify { userRepository.save(user) }
        assertThatThrownBy { service.approve(user.id) }.isInstanceOf(ConflictException::class.java)
        assertThatThrownBy { service.approve(UUID.randomUUID()) }.isInstanceOf(NotFoundException::class.java)
    }

    @Test
    fun `only a waiting account can be declined`() {
        every { adminService.hardDeleteUser(user.id) } just Runs

        assertThatThrownBy { service.decline(user.id) }.isInstanceOf(ConflictException::class.java)
        verify(exactly = 0) { adminService.hardDeleteUser(any()) }

        user.approvedAt = null
        service.decline(user.id)
        verify { adminService.hardDeleteUser(user.id) }
    }

    @Test
    fun `an unchanged email and date change nothing`() {
        val edit = service.editUser(user.id, " OLD@test.com ", ExamDateChange(null))

        assertThat(edit.fieldsChanged).isEmpty()
        assertThat(edit.oldEmail).isNull()
        assertThat(user.tokenVersion).isZero()
        verify(exactly = 0) { userStatsRepository.save(any()) }
    }

    @Test
    fun `a new email and date are saved, keeping the refresh tokens`() {
        val date = LocalDate.now(ZoneOffset.UTC).plusDays(5)
        every { accountService.validEmail("new@test.com") } returns "new@test.com"
        every { accountService.moveToEmail(user, "new@test.com") } answers { user.email = "new@test.com" }
        every { userStatsRepository.save(any()) } answers { firstArg() }

        val edit = service.editUser(user.id, "New@test.com", ExamDateChange(date))

        assertThat(edit.fieldsChanged).containsExactly("email", "examDate")
        assertThat(edit.oldEmail).isEqualTo("old@test.com")
        assertThat(user.tokenVersion).isEqualTo(1)
        verify { userStatsRepository.save(match { it.userId == user.id && it.examDate == date }) }
        verify(exactly = 0) { refreshTokenRepository.deleteByUserId(any()) }
    }

    @Test
    fun `a past date is refused unless it is the one saved`() {
        val past = LocalDate.now(ZoneOffset.UTC).minusDays(3)
        assertThatThrownBy { service.editUser(user.id, null, ExamDateChange(past)) }
            .isInstanceOf(ValidationException::class.java)

        every { userStatsRepository.findByUserIdForUpdate(user.id) } returns UserStats(userId = user.id, examDate = past)
        assertThat(service.editUser(user.id, null, ExamDateChange(past)).fieldsChanged).isEmpty()
    }

    @Test
    fun `what is left out stays as it is`() {
        val saved = UserStats(userId = user.id, examDate = LocalDate.now(ZoneOffset.UTC).plusDays(5))
        every { userStatsRepository.findByUserIdForUpdate(user.id) } returns saved

        assertThat(service.editUser(user.id, null, null).fieldsChanged).isEmpty()
        assertThat(saved.examDate).isNotNull()
        verify(exactly = 0) { userStatsRepository.save(any()) }
    }

    @Test
    fun `a temporary password is strong, stored hashed and ends every session`() {
        val password = service.setTemporaryPassword(user.id)

        assertThat(password).hasSize(16).doesNotContainPattern("[0Oo1lI]")
        assertThat(service.setTemporaryPassword(user.id)).isNotEqualTo(password)
        assertThat(user.mustChangePassword).isTrue()
        assertThat(user.tokenVersion).isEqualTo(2)
        assertThat(user.passwordHash).startsWith("$2a$12$")
        verify { refreshTokenRepository.deleteByUserId(user.id) }
    }

    @Test
    fun `an unknown user is not found`() {
        assertThatThrownBy { service.setTemporaryPassword(UUID.randomUUID()) }
            .isInstanceOf(NotFoundException::class.java)
    }

    @Test
    fun `the fourth view of a day is refused`() {
        val admin = User(email = "admin@test.com", passwordHash = "h")
        every { userRepository.findByIdForUpdate(admin.id) } returns admin
        every { userRepository.findById(user.id) } returns java.util.Optional.of(user)
        every {
            auditLogRepository.countByEventTypeAndUserIdAndActorIdAndCreatedAtGreaterThanEqual(
                "ADMIN_IMPERSONATE", user.id, admin.id, any()
            )
        } returns 3

        assertThatThrownBy { service.startViewAs(user.id, admin.id) }.isInstanceOf(RateLimitException::class.java)
        verify(exactly = 0) { auditLogRepository.save(any()) }
    }
}
