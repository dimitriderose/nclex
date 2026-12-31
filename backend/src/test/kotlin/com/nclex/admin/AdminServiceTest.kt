package com.nclex.admin

import com.nclex.exception.ValidationException
import com.nclex.exception.ConflictException
import com.nclex.exception.NotFoundException
import com.nclex.model.*
import com.nclex.scheduled.ContentCacheRefreshService
import com.nclex.stats.ReadinessScoreService
import com.nclex.repository.*
import io.mockk.*
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Nested
import org.junit.jupiter.api.Test
import org.springframework.data.domain.PageImpl
import org.springframework.data.domain.PageRequest
import org.springframework.data.domain.Pageable
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.*

class AdminServiceTest {

    private val userRepository: UserRepository = mockk()
    private val userStatsRepository: UserStatsRepository = mockk()
    private val auditLogRepository: AuditLogRepository = mockk()
    private val contentCacheRepository: ContentCacheRepository = mockk()
    private val questionReportRepository: QuestionReportRepository = mockk()
    private val flaggedQuestionRepository: FlaggedQuestionRepository = mockk()
    private val refreshTokenRepository: RefreshTokenRepository = mockk()
    private val questionAttemptRepository: QuestionAttemptRepository = mockk()
    private val ngnResultRepository: NgnResultRepository = mockk()
    private val reportedQuestionService: ReportedQuestionService = mockk()

    private val refreshService: ContentCacheRefreshService = mockk()

    private lateinit var service: AdminService

    @BeforeEach
    fun setUp() {
        service = AdminService(
            userRepository,
            userStatsRepository,
            auditLogRepository,
            contentCacheRepository,
            questionReportRepository,
            flaggedQuestionRepository,
            refreshTokenRepository,
            refreshService,
            questionAttemptRepository,
            ngnResultRepository,
            reportedQuestionService,
            ReadinessScoreService()
        )
        every { userRepository.findAllById(any()) } returns emptyList()
    }

    private fun createUser(
        id: UUID = UUID.randomUUID(),
        email: String = "test@test.com",
        role: UserRole = UserRole.USER
    ) = User(
        id = id,
        email = email,
        passwordHash = "hash",
        role = role,
        tokenVersion = 0
    )

    private fun createStats(userId: UUID) = UserStats(
        userId = userId,
        topicScores = emptyMap(),
        history = listOf(mapOf("q" to 1), mapOf("q" to 2)),
        readinessScore = 75.0,
        lastActiveAt = Instant.now()
    )

    // ── listUsers ───────────────────────────────────────────────────

    @Nested
    inner class ListUsers {

        @Test
        fun `without search returns all users`() {
            val user = createUser()
            val stats = createStats(user.id)
            val page = PageImpl(listOf(user), PageRequest.of(0, 25), 1)

            every { userRepository.findAll(any<Pageable>()) } returns page
            every { userStatsRepository.findByUserIdIn(listOf(user.id)) } returns listOf(stats)

            val result = service.listUsers(null, 0, 25)

            @Suppress("UNCHECKED_CAST")
            val users = result["users"] as List<AdminUserDto>
            assertThat(users).hasSize(1)
            assertThat(users[0].email).isEqualTo("test@test.com")
            assertThat(users[0].questionsAnswered).isEqualTo(2)
            assertThat(users[0].readinessScore).isEqualTo(75.0)
            assertThat(result["totalElements"]).isEqualTo(1L)
        }

        @Test
        fun `a search is matched literally`() {
            val user = createUser(email = "admin@test.com")
            val page = PageImpl(listOf(user), PageRequest.of(0, 25), 1)

            every { userRepository.findFiltered("%a\\_\\%%", any(), any(), any(), any(), any(), any()) } returns page
            every { userStatsRepository.findByUserIdIn(listOf(user.id)) } returns emptyList()

            val result = service.listUsers("A_%", 0, 25)

            @Suppress("UNCHECKED_CAST")
            val users = result["users"] as List<AdminUserDto>
            assertThat(users).hasSize(1)
            assertThat(users[0].questionsAnswered).isEqualTo(0) // null stats
            assertThat(users[0].readinessScore).isNull()
            assertThat(users[0].lastActiveAt).isNull()
        }

        @Test
        fun `handles null stats gracefully`() {
            val user = createUser()
            val page = PageImpl(listOf(user), PageRequest.of(0, 25), 1)

            every { userRepository.findAll(any<Pageable>()) } returns page
            every { userStatsRepository.findByUserIdIn(listOf(user.id)) } returns emptyList()

            val result = service.listUsers(null, 0, 25)

            @Suppress("UNCHECKED_CAST")
            val users = result["users"] as List<AdminUserDto>
            assertThat(users[0].questionsAnswered).isEqualTo(0)
            assertThat(users[0].readinessScore).isNull()
        }

        @Test
        fun `blank search treated as no search`() {
            val page = PageImpl(emptyList<User>(), PageRequest.of(0, 25), 0)
            every { userRepository.findAll(any<Pageable>()) } returns page
            every { userStatsRepository.findByUserIdIn(emptyList()) } returns emptyList()

            service.listUsers("  ", 0, 25)
            verify { userRepository.findAll(any<Pageable>()) }
        }
    }

    // ── getUserDetail ───────────────────────────────────────────────

    @Nested
    inner class GetUserDetail {

        @Test
        fun `found returns AdminUserDto`() {
            val userId = UUID.randomUUID()
            val user = createUser(id = userId)
            val stats = createStats(userId)

            every { userRepository.findById(userId) } returns Optional.of(user)
            every { userStatsRepository.findByUserId(userId) } returns stats

            val result = service.getUserDetail(userId)
            assertThat(result.id).isEqualTo(userId)
            assertThat(result.questionsAnswered).isEqualTo(2)
        }

        @Test
        fun `counts the topic totals when they exceed the history, and reports no score as null`() {
            val userId = UUID.randomUUID()
            val stats = createStats(userId).apply {
                topicScores = mapOf(
                    "Management of Care" to mapOf("correct" to 20, "total" to 30),
                    "Basic Care and Comfort" to mapOf("correct" to 1.5, "total" to 4),
                    "Psychosocial Integrity" to "free-form"
                )
                readinessScore = 0.0
            }
            every { userRepository.findById(userId) } returns Optional.of(createUser(id = userId))
            every { userStatsRepository.findByUserId(userId) } returns stats

            val result = service.getUserDetail(userId)

            assertThat(result.questionsAnswered).isEqualTo(34)
            assertThat(result.readinessScore).isNull()
        }

        @Test
        fun `not found throws NotFoundException`() {
            val userId = UUID.randomUUID()
            every { userRepository.findById(userId) } returns Optional.empty()

            assertThatThrownBy { service.getUserDetail(userId) }
                .isInstanceOf(NotFoundException::class.java)
                .hasMessageContaining("User not found")
        }
    }

    // ── updateRole ──────────────────────────────────────────────────

    @Nested
    inner class UpdateRole {

        @Test
        fun `success updates role and bumps tokenVersion`() {
            val userId = UUID.randomUUID()
            val user = createUser(id = userId)
            val stats = createStats(userId)

            every { userRepository.findByIdForUpdate(userId) } returns user
            every { userRepository.findById(userId) } returns Optional.of(user)
            every { userRepository.save(any()) } answers { firstArg() }
            every { userStatsRepository.findByUserId(userId) } returns stats

            val result = service.updateRole(userId, "ADMIN")

            assertThat(result.role).isEqualTo("ADMIN")
            assertThat(user.tokenVersion).isEqualTo(1)
            verify { userRepository.save(user) }
        }

        @Test
        fun `an unknown role is refused`() {
            val user = createUser()
            every { userRepository.findByIdForUpdate(user.id) } returns user

            assertThatThrownBy { service.updateRole(user.id, "OWNER") }.isInstanceOf(ValidationException::class.java)
            assertThat(user.tokenVersion).isZero()
        }

        @Test
        fun `not found throws NotFoundException`() {
            val userId = UUID.randomUUID()
            every { userRepository.findByIdForUpdate(userId) } returns null

            assertThatThrownBy { service.updateRole(userId, "ADMIN") }
                .isInstanceOf(NotFoundException::class.java)
        }
    }

    // ── softDeleteUser ──────────────────────────────────────────────

    @Nested
    inner class SoftDeleteUser {

        @Test
        fun `sets deletionRequestedAt`() {
            val userId = UUID.randomUUID()
            val user = createUser(id = userId)

            every { userRepository.findByIdForUpdate(userId) } returns user
            every { userRepository.save(any()) } answers { firstArg() }
            every { refreshTokenRepository.deleteByUserId(userId) } just Runs

            service.softDeleteUser(userId)

            assertThat(user.deletionRequestedAt).isNotNull()
            assertThat(user.tokenVersion).isEqualTo(1)
            verify { userRepository.save(user) }
        }

        @Test
        fun `deletes refresh tokens after locking the user`() {
            val userId = UUID.randomUUID()
            val user = createUser(id = userId)

            every { userRepository.findByIdForUpdate(userId) } returns user
            every { userRepository.save(any()) } answers { firstArg() }
            every { refreshTokenRepository.deleteByUserId(userId) } just Runs

            service.softDeleteUser(userId)

            verifyOrder {
                userRepository.findByIdForUpdate(userId)
                refreshTokenRepository.deleteByUserId(userId)
            }
        }

        @Test
        fun `not found throws NotFoundException`() {
            val userId = UUID.randomUUID()
            every { userRepository.findByIdForUpdate(userId) } returns null

            assertThatThrownBy { service.softDeleteUser(userId) }
                .isInstanceOf(NotFoundException::class.java)
        }
    }

    // ── deactivation and reactivation ───────────────────────────────

    @Nested
    inner class Deactivation {

        private val user = createUser()
        private val scheduledAt = Instant.parse("2027-01-21T12:00:00Z")
        private val requestedByStudent = scheduledAt.minus(30, ChronoUnit.DAYS)

        @BeforeEach
        fun found() {
            every { userRepository.findByIdForUpdate(user.id) } returns user
            every { userRepository.save(any()) } answers { firstArg() }
            every { refreshTokenRepository.deleteByUserId(user.id) } just Runs
        }

        @Test
        fun `only an admin's mark counts as deactivated`() {
            assertThat(user.deactivated).isFalse()
            user.deletionScheduledAt = scheduledAt
            user.deletionRequestedAt = requestedByStudent
            assertThat(user.deactivated).isFalse()
            user.deletionRequestedAt = requestedByStudent.plusSeconds(1)
            assertThat(user.deactivated).isTrue()
            user.deletionScheduledAt = null
            assertThat(user.deactivated).isTrue()
        }

        @Test
        fun `deactivating again keeps the original date`() {
            val original = Instant.parse("2026-01-01T00:00:00Z")
            user.deletionRequestedAt = original

            service.softDeleteUser(user.id)

            assertThat(user.deletionRequestedAt).isEqualTo(original)
        }

        @Test
        fun `deactivating overwrites the student's own request`() {
            user.deletionScheduledAt = scheduledAt
            user.deletionRequestedAt = requestedByStudent

            service.softDeleteUser(user.id)

            assertThat(user.deactivated).isTrue()
            assertThat(user.deletionScheduledAt).isEqualTo(scheduledAt)
        }

        @Test
        fun `reactivating clears the deactivation`() {
            user.deletionRequestedAt = Instant.now()

            service.reactivateUser(user.id)

            assertThat(user.deletionRequestedAt).isNull()
            verify { userRepository.save(user) }
        }

        @Test
        fun `reactivating leaves the student's deletion scheduled`() {
            user.deletionScheduledAt = scheduledAt
            user.deletionRequestedAt = Instant.now()

            service.reactivateUser(user.id)

            assertThat(user.deletionRequestedAt).isEqualTo(requestedByStudent)
            assertThat(user.deletionScheduledAt).isEqualTo(scheduledAt)
        }

        @Test
        fun `reactivating a user who is not deactivated conflicts`() {
            assertThatThrownBy { service.reactivateUser(user.id) }.isInstanceOf(ConflictException::class.java)
            user.deletionScheduledAt = scheduledAt
            user.deletionRequestedAt = requestedByStudent
            assertThatThrownBy { service.reactivateUser(user.id) }.isInstanceOf(ConflictException::class.java)
            verify(exactly = 0) { userRepository.save(any()) }
        }

        @Test
        fun `reactivating an unknown user throws NotFoundException`() {
            val unknown = UUID.randomUUID()
            every { userRepository.findByIdForUpdate(unknown) } returns null

            assertThatThrownBy { service.reactivateUser(unknown) }.isInstanceOf(NotFoundException::class.java)
        }
    }

    // ── hardDeleteUser ──────────────────────────────────────────────

    @Nested
    inner class HardDeleteUser {

        @Test
        fun `deletes user stats and flags`() {
            val userId = UUID.randomUUID()

            every { userRepository.existsById(userId) } returns true
            every { userStatsRepository.deleteByUserId(userId) } just Runs
            every { flaggedQuestionRepository.deleteByUserId(userId) } just Runs
            every { auditLogRepository.deleteByUserId(userId) } just Runs
            every { auditLogRepository.anonymiseActor(userId) } just Runs
            every { userRepository.deleteById(userId) } just Runs

            service.hardDeleteUser(userId)

            verify { auditLogRepository.deleteByUserId(userId) }
            verify { auditLogRepository.anonymiseActor(userId) }
            verify { userStatsRepository.deleteByUserId(userId) }
            verify { flaggedQuestionRepository.deleteByUserId(userId) }
            verify { userRepository.deleteById(userId) }
        }

        @Test
        fun `an unknown user is a 404`() {
            val userId = UUID.randomUUID()
            every { userRepository.existsById(userId) } returns false

            assertThatThrownBy { service.hardDeleteUser(userId) }.isInstanceOf(NotFoundException::class.java)
            verify(exactly = 0) { userRepository.deleteById(any()) }
        }
    }

    // ── getAuditLog ─────────────────────────────────────────────────

    @Nested
    inner class GetAuditLog {

        @Test
        fun `filters applied and pagination works`() {
            val userId = UUID.randomUUID()
            val log = AuditLog(eventType = "TEST", userId = userId)
            val page = PageImpl(listOf(log))

            every {
                auditLogRepository.findFiltered(
                    eq("TEST"), eq(userId), any(), any(), eq(""), any()
                )
            } returns page

            val result = service.getAuditLog("TEST", userId, null, null, 0, 50)

            @Suppress("UNCHECKED_CAST")
            val logs = result["logs"] as List<AuditLogDto>
            assertThat(logs).hasSize(1)
            assertThat(result["currentPage"]).isEqualTo(0)
        }

        @Test
        fun `null filters use defaults`() {
            val page = PageImpl(emptyList<AuditLog>())

            every {
                auditLogRepository.findFiltered(isNull(), isNull(), any(), any(), eq(""), any())
            } returns page

            val result = service.getAuditLog(null, null, null, null, 0, 50)
            assertThat(result["totalElements"]).isEqualTo(0L)
        }
    }

    // ── exportAuditLogCsv ───────────────────────────────────────────

    @Nested
    inner class ExportAuditLogCsv {

        @Test
        fun `correct CSV format`() {
            val userId = UUID.randomUUID()
            val log = AuditLog(
                eventType = "TEST",
                userId = userId,
                actorId = userId,
                ipAddress = "127.0.0.1",
                metadata = mapOf("key" to "value")
            )

            every { auditLogRepository.findAllFiltered(any(), any(), any(), any(), any()) } returns listOf(log)

            val csv = service.exportAuditLogCsv(null, null, null, null)

            assertThat(csv).contains("id,event_type,user_id,actor_id,ip_address,created_at,metadata")
            assertThat(csv).contains("TEST")
            assertThat(csv).contains(userId.toString())
            assertThat(csv).contains("127.0.0.1")
        }

        @Test
        fun `metadata with quotes, a comma and a newline stays in one quoted field`() {
            val metadata = mapOf("stem" to "The client says \"no\", then leaves.\nWhat next?")
            every { auditLogRepository.findAllFiltered(any(), any(), any(), any(), any()) } returns
                listOf(AuditLog(eventType = "QUESTION_REJECTED", metadata = metadata))

            val rows = service.exportAuditLogCsv(null, null, null, null).trimEnd().lines()

            assertThat(rows).hasSize(2)
            val field = rows[1].substring(rows[1].indexOf(",\"") + 1).removeSuffix(",,") // no addresses
            assertThat(field).startsWith("\"").endsWith("\"")
            val inner = field.drop(1).dropLast(1)
            // Every quote is doubled, so none of them ends the field early.
            assertThat(inner.replace("\"\"", "")).doesNotContain("\"")
            val json = inner.replace("\"\"", "\"")
            assertThat(com.fasterxml.jackson.databind.ObjectMapper().readValue(json, Map::class.java)).isEqualTo(metadata)
        }

        @Test
        fun `handles null fields in CSV`() {
            val log = AuditLog(
                eventType = "TEST",
                userId = null,
                actorId = null,
                ipAddress = null
            )

            every { auditLogRepository.findAllFiltered(any(), any(), any(), any(), any()) } returns listOf(log)

            val csv = service.exportAuditLogCsv(null, null, null, null)
            assertThat(csv).contains("TEST")
        }
    }

    // ── getUserDetail null stats branches ────────────────────────────

    @Nested
    inner class GetUserDetailNullStats {

        @Test
        fun `null stats returns defaults for all optional fields`() {
            val userId = UUID.randomUUID()
            val user = createUser(id = userId)

            every { userRepository.findById(userId) } returns Optional.of(user)
            every { userStatsRepository.findByUserId(userId) } returns null

            val result = service.getUserDetail(userId)
            assertThat(result.lastActiveAt).isNull()
            assertThat(result.questionsAnswered).isEqualTo(0)
            assertThat(result.readinessScore).isNull()
        }
    }

    // ── getAuditLog with from/to dates ──────────────────────────────

    @Nested
    inner class GetAuditLogWithDates {

        @Test
        fun `explicit from and to dates are passed through`() {
            val from = Instant.now().minusSeconds(3600)
            val to = Instant.now()
            val page = PageImpl(emptyList<AuditLog>())

            every {
                auditLogRepository.findFiltered(isNull(), isNull(), eq(from), eq(to), eq(""), any())
            } returns page

            val result = service.getAuditLog(null, null, from, to, 0, 50)
            assertThat(result["totalElements"]).isEqualTo(0L)
        }
    }

    // ── exportAuditLogCsv with from/to dates ────────────────────────

    @Nested
    inner class ExportAuditLogCsvWithDates {

        @Test
        fun `explicit from and to dates are passed through`() {
            val from = Instant.now().minusSeconds(7200)
            val to = Instant.now()

            every { auditLogRepository.findAllFiltered(isNull(), isNull(), eq(from), eq(to), eq("")) } returns emptyList()

            val csv = service.exportAuditLogCsv(null, null, from, to)
            assertThat(csv).contains("id,event_type")
        }
    }

    // ── triggerCacheRefresh ─────────────────────────────────────────

    @Nested
    inner class TriggerCacheRefresh {

        @Test
        fun `starts the refresh when none is running`() {
            every { refreshService.reserve() } returns true
            every { refreshService.refreshReserved(any()) } just Runs

            assertThat(service.triggerCacheRefresh(null)).isEqualTo("refresh_triggered")
            assertThat(service.triggerCacheRefresh("fda_labels")).isEqualTo("refresh_triggered")

            verify { refreshService.refreshReserved(null) }
            verify { refreshService.refreshReserved("fda_labels") }
        }

        @Test
        fun `says so when one is already running`() {
            every { refreshService.reserve() } returns false

            assertThat(service.triggerCacheRefresh("rxnorm")).isEqualTo("already_running")

            verify(exactly = 0) { refreshService.refreshReserved(any()) }
        }

        @Test
        fun `releases the claim if the refresh cannot be started`() {
            every { refreshService.reserve() } returns true
            every { refreshService.refreshReserved(any()) } throws IllegalStateException("no thread")
            every { refreshService.release() } just Runs

            assertThatThrownBy { service.triggerCacheRefresh(null) }.hasMessage("no thread")

            verify { refreshService.release() }
        }

        @Test
        fun `an unknown source starts nothing`() {
            assertThatThrownBy { service.triggerCacheRefresh("everything") }
                .isInstanceOf(ValidationException::class.java)

            verify(exactly = 0) { refreshService.reserve() }
        }
    }

    // ── getReports ──────────────────────────────────────────────────

    @Nested
    inner class GetReports {

        private fun report() = QuestionReport(
            userId = UUID.randomUUID(),
            questionTopic = "Pharm",
            reportReason = "Wrong rationale",
            status = ReportStatus.PENDING
        )

        private fun ranked(reportId: UUID, count: Long): RankedReport = object : RankedReport {
            override val id = reportId
            override val matchingReports = count
        }

        @Test
        fun `returns reports in ranked order with their match counts`() {
            val first = report()
            val second = report()
            val pageable = PageRequest.of(1, 2)
            val page = PageImpl(listOf(ranked(first.id, 3), ranked(second.id, 1)), pageable, 4)

            every { questionReportRepository.findRankedByStatus("PENDING", null, null, any(), any(), pageable) } returns page
            every { questionReportRepository.findAllById(listOf(first.id, second.id)) } returns listOf(second, first)

            every { reportedQuestionService.targets(any()) } answers {
                firstArg<List<QuestionReport>>().associate {
                    it.id to ReportTargetDto(TargetKind.NONE, inUse = false, pulled = false)
                }
            }

            val result = service.getReports("pending", 1, 2)

            @Suppress("UNCHECKED_CAST")
            val reports = result["reports"] as List<AdminReportDto>
            assertThat(reports).containsExactly(
                AdminReportDto.from(first, 3, ReportTargetDto(TargetKind.NONE, inUse = false, pulled = false)),
                AdminReportDto.from(second, 1, ReportTargetDto(TargetKind.NONE, inUse = false, pulled = false))
            )
            assertThat(result["totalElements"]).isEqualTo(4L)
            assertThat(result["totalPages"]).isEqualTo(2)
            assertThat(result["currentPage"]).isEqualTo(1)
        }
    }

    // ── updateReport ────────────────────────────────────────────────

    @Nested
    inner class UpdateReport {

        private fun openReport(inUse: Boolean): QuestionReport {
            val report = QuestionReport(userId = UUID.randomUUID(), questionTopic = "Pharm", reportReason = "Wrong")
            every { questionReportRepository.findById(report.id) } returns Optional.of(report)
            every { reportedQuestionService.mayStillBeServed(report) } returns inUse
            return report
        }

        @Test
        fun `cannot be marked fixed while the question is in use`() {
            val report = openReport(inUse = true)

            assertThatThrownBy { service.updateReport(report.id, "fixed", null) }
                .isInstanceOf(ConflictException::class.java)
                .hasMessage("Pull or correct the question instead")
            assertThat(report.status).isEqualTo(ReportStatus.PENDING)
        }

        @Test
        fun `can be marked fixed once the question is out of use`() {
            val report = openReport(inUse = false)
            every { questionReportRepository.save(any()) } answers { firstArg() }

            service.updateReport(report.id, "FIXED", null)

            assertThat(report.status).isEqualTo(ReportStatus.FIXED)
        }

        @Test
        fun `keeps the notes when none are sent`() {
            val report = openReport(inUse = false)
            report.reviewNotes = "Earlier note"
            every { questionReportRepository.save(any()) } answers { firstArg() }

            service.updateReport(report.id, "FIXED", null)

            assertThat(report.reviewNotes).isEqualTo("Earlier note")
        }

        @Test
        fun `success updates report`() {
            val reportId = UUID.randomUUID()
            val report = QuestionReport(
                id = reportId,
                userId = UUID.randomUUID(),
                questionTopic = "Pharm",
                reportReason = "Wrong",
                status = ReportStatus.PENDING
            )

            every { questionReportRepository.findById(reportId) } returns Optional.of(report)
            every { questionReportRepository.save(any()) } answers { firstArg() }

            val result = service.updateReport(reportId, "REVIEWED", "Looks correct")

            assertThat(result["status"]).isEqualTo("updated")
            assertThat(report.status).isEqualTo(ReportStatus.REVIEWED)
            assertThat(report.reviewNotes).isEqualTo("Looks correct")
            assertThat(report.reviewedAt).isNotNull()
        }

        @Test
        fun `not found throws NotFoundException`() {
            val reportId = UUID.randomUUID()
            every { questionReportRepository.findById(reportId) } returns Optional.empty()

            assertThatThrownBy { service.updateReport(reportId, "REVIEWED", null) }
                .isInstanceOf(NotFoundException::class.java)
                .hasMessageContaining("Report not found")
        }
    }

    // ── getContentCacheStatus ───────────────────────────────────────

    @Nested
    inner class GetContentCacheStatus {

        @Test
        fun `maps source stats correctly`() {
            val now = Instant.now()
            every { contentCacheRepository.getSourceStats("medlineplus", any()) } returns
                mapOf("total" to 0L, "expired" to null, "lastUpdated" to null, "oldest" to null, "newest" to null)
            every { contentCacheRepository.getSourceStats("fda_labels", any()) } returns mapOf(
                "total" to 10L,
                "expired" to 2L,
                "lastUpdated" to now,
                "oldest" to now.minusSeconds(3600),
                "newest" to now
            )
            every { contentCacheRepository.getSourceStats("rxnorm", any()) } returns mapOf(
                "total" to 5L,
                "expired" to 0L,
                "lastUpdated" to null,
                "oldest" to null,
                "newest" to null
            )

            val result = service.getContentCacheStatus()

            assertThat(result).hasSize(3)
            assertThat(result[0].source).isEqualTo("fda_labels")
            assertThat(result[0].entryCount).isEqualTo(10L)
            assertThat(result[0].expiredCount).isEqualTo(2L)
            assertThat(result[1].source).isEqualTo("medlineplus")
            assertThat(result[1].expiredCount).isZero()
            assertThat(result[2].source).isEqualTo("rxnorm")
            assertThat(result[2].lastIndexedAt).isNull()
        }
    }

    // ── getKpis ─────────────────────────────────────────────────────

    @Nested
    inner class GetKpis {

        @Test
        fun `counts correct event types`() {
            every { userRepository.count() } returns 100L
            every { userStatsRepository.countByLastActiveAtAfter(any()) } returns 25L
            every { userRepository.countByCreatedAtAfter(any()) } returns 10L
            every { auditLogRepository.countByEventTypeAndCreatedAtAfter("CLAUDE_CHAT", any()) } returns 50L
            every { auditLogRepository.countByEventTypeAndCreatedAtAfter("ERROR", any()) } returns 3L
            every { auditLogRepository.countByEventTypeAndCreatedAtAfter("RATE_LIMIT_HIT", any()) } returns 5L
            every { auditLogRepository.countByEventTypeAndCreatedAtAfter("CLAUDE_CALL", any()) } returns 7L
            every { questionAttemptRepository.countByAttemptedAtGreaterThanEqual(any()) } returns 180L
            every { ngnResultRepository.countByAnsweredAtGreaterThanEqual(any()) } returns 20L
            every { userStatsRepository.averageReadinessScore() } returns 72.5
            every { auditLogRepository.countByEventTypeAndCreatedAtAfter("CLIENT_ERROR", any()) } returns 2L
            every { auditLogRepository.countByEventTypeAndCreatedAtAfter("AUTH_FAILURE", any()) } returns 1L
            every { auditLogRepository.countByEventTypeAndCreatedAtAfter("EXTERNAL_SERVICE_ERROR", any()) } returns 4L

            val result = service.getKpis()

            assertThat(result.totalUsers).isEqualTo(100L)
            assertThat(result.activeUsersToday).isEqualTo(25L)
            assertThat(result.questionsAnsweredToday).isEqualTo(200L)
            assertThat(result.claudeApiCallsToday).isEqualTo(57L)
            assertThat(result.errorCountToday).isEqualTo(3L)
            assertThat(result.rateLimitHitsToday).isEqualTo(5L)
            assertThat(result.signupsThisWeek).isEqualTo(10L)
            assertThat(result.avgReadinessScore).isEqualTo(72.5)
            assertThat(result.clientErrorsToday).isEqualTo(2L)
            assertThat(result.authFailuresToday).isEqualTo(1L)
            assertThat(result.externalServiceErrorsToday).isEqualTo(4L)
        }

        @Test
        fun `null average readiness defaults to 0`() {
            every { userRepository.count() } returns 0L
            every { userStatsRepository.countByLastActiveAtAfter(any()) } returns 0L
            every { userRepository.countByCreatedAtAfter(any()) } returns 0L
            every { auditLogRepository.countByEventTypeAndCreatedAtAfter(any(), any()) } returns 0L
            every { userStatsRepository.averageReadinessScore() } returns null
            every { questionAttemptRepository.countByAttemptedAtGreaterThanEqual(any()) } returns 0L
            every { ngnResultRepository.countByAnsweredAtGreaterThanEqual(any()) } returns 0L

            val result = service.getKpis()
            assertThat(result.avgReadinessScore).isEqualTo(0.0)
        }
    }
}
