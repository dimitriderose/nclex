package com.nclex.admin

import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.content.ContentCatalogue
import com.nclex.exception.ConflictException
import com.nclex.exception.NotFoundException
import com.nclex.exception.ValidationException
import com.nclex.model.*
import com.nclex.repository.*
import com.nclex.scheduled.ContentCacheRefreshService
import com.nclex.stats.ReadinessScoreService
import org.slf4j.LoggerFactory
import org.springframework.data.domain.PageRequest
import org.springframework.data.domain.Sort
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID

@Service
class AdminService(
    private val userRepository: UserRepository,
    private val userStatsRepository: UserStatsRepository,
    private val auditLogRepository: AuditLogRepository,
    private val contentCacheRepository: ContentCacheRepository,
    private val questionReportRepository: QuestionReportRepository,
    private val flaggedQuestionRepository: FlaggedQuestionRepository,
    private val refreshTokenRepository: RefreshTokenRepository,
    private val contentCacheRefreshService: ContentCacheRefreshService,
    private val questionAttemptRepository: QuestionAttemptRepository,
    private val ngnResultRepository: NgnResultRepository,
    private val reportedQuestionService: ReportedQuestionService,
    private val readinessScoreService: ReadinessScoreService
) {
    private val logger = LoggerFactory.getLogger(javaClass)
    private val mapper = ObjectMapper()

    // ── User Management ──────────────────────────────────────────────

    fun listUsers(search: String?, page: Int, size: Int, filters: UserFilters = UserFilters()): Map<String, Any> {
        val pageable = PageRequest.of(page, size, Sort.by(Sort.Direction.DESC, "createdAt"))
        val usersPage = if (search.isNullOrBlank() && filters == UserFilters()) {
            userRepository.findAll(pageable)
        } else {
            userRepository.findFiltered(
                containsPattern(search?.takeIf { it.isNotBlank() } ?: ""),
                filters.roles,
                filters.created.start,
                filters.created.end,
                filters.minScore,
                filters.maxScore,
                pageable
            )
        }

        val userIds = usersPage.content.map { it.id }
        val statsMap = userStatsRepository.findByUserIdIn(userIds)
            .associateBy { it.userId }

        val userDtos = usersPage.content.map { toDto(it, statsMap[it.id]) }

        return mapOf(
            "users" to userDtos,
            "totalElements" to usersPage.totalElements,
            "totalPages" to usersPage.totalPages,
            "currentPage" to page
        )
    }

    fun getUserDetail(userId: UUID): AdminUserDto {
        val user = userRepository.findById(userId)
            .orElseThrow { NotFoundException("User not found: $userId") }
        return toDto(user, userStatsRepository.findByUserId(userId))
    }

    private fun toDto(user: User, stats: UserStats?): AdminUserDto {
        val score = stats?.readinessScore?.takeIf { it > 0 }
        return AdminUserDto(
            id = user.id,
            email = user.email,
            role = user.role.name,
            createdAt = user.createdAt,
            updatedAt = user.updatedAt,
            deletionRequestedAt = user.deletionRequestedAt,
            deactivated = user.deactivated,
            lastActiveAt = stats?.lastActiveAt,
            questionsAnswered = questionsAnswered(stats),
            readinessScore = score,
            examDate = stats?.examDate,
            readinessBand = score?.let(readinessScoreService::classifyBand),
            mustChangePassword = user.mustChangePassword,
            waitingForApproval = user.waitingForApproval,
            twoFactorSetUp = user.twoFactorAt != null
        )
    }

    /** Practice history alone leaves out exam and case answers, which the topic totals include. */
    private fun questionsAnswered(stats: UserStats?): Int {
        if (stats == null) return 0
        val inTopics = ReadinessScoreService.NCLEX_WEIGHTS.keys.sumOf {
            ((stats.topicScores[it] as? Map<*, *>)?.get("total") as? Number)?.toInt() ?: 0
        }
        return maxOf(stats.history.size, inTopics)
    }

    @Transactional
    fun updateRole(userId: UUID, role: String): AdminUserDto {
        val user = userRepository.findByIdForUpdate(userId)
            ?: throw NotFoundException("User not found: $userId")
        user.role = UserRole.entries.find { it.name == role.uppercase() }
            ?: throw ValidationException("Role must be USER or ADMIN")
        user.updatedAt = Instant.now()
        // Bump token version so existing tokens are invalidated
        user.tokenVersion++
        userRepository.save(user)
        return getUserDetail(userId)
    }

    @Transactional
    fun softDeleteUser(userId: UUID) {
        val user = userRepository.findByIdForUpdate(userId)
            ?: throw NotFoundException("User not found: $userId")
        // Deactivating again keeps the original date.
        if (!user.deactivated) user.deletionRequestedAt = Instant.now()
        user.updatedAt = Instant.now()
        user.tokenVersion++
        // Otherwise the session would renew itself.
        refreshTokenRepository.deleteByUserId(userId)
        userRepository.save(user)
    }

    @Transactional
    fun reactivateUser(userId: UUID) {
        val user = userRepository.findByIdForUpdate(userId)
            ?: throw NotFoundException("User not found: $userId")
        if (!user.deactivated) throw ConflictException("This account is not deactivated")
        // A deletion the student asked for stays scheduled, and theirs to cancel.
        user.deletionRequestedAt = user.studentRequestedAt
        user.updatedAt = Instant.now()
        userRepository.save(user)
    }

    @Transactional
    fun hardDeleteUser(userId: UUID) {
        if (!userRepository.existsById(userId)) throw NotFoundException("User not found: $userId")
        userStatsRepository.deleteByUserId(userId)
        // audit_log would only be anonymised by its foreign key, keeping the IP address.
        auditLogRepository.deleteByUserId(userId)
        auditLogRepository.anonymiseActor(userId)
        flaggedQuestionRepository.deleteByUserId(userId)
        userRepository.deleteById(userId)
        logger.warn("Hard deleted user and related data: {}", userId)
    }

    // ── Audit Log ────────────────────────────────────────────────────

    fun getAuditLog(
        eventType: String?,
        userId: UUID?,
        from: Instant?,
        to: Instant?,
        page: Int,
        size: Int,
        email: String? = null
    ): Map<String, Any> {
        val pageable = PageRequest.of(page, size, Sort.by(Sort.Direction.DESC, "createdAt"))
        val fromDate = from ?: Instant.EPOCH
        val toDate = to ?: Instant.now()

        val logsPage = auditLogRepository.findFiltered(
            eventType = eventType,
            userId = userId,
            fromDate = fromDate,
            toDate = toDate,
            emailPattern = emailPattern(email),
            pageable = pageable
        )

        val emails = emailsOf(logsPage.content)
        return mapOf(
            "logs" to logsPage.content.map { AuditLogDto.from(it, emails) },
            "totalElements" to logsPage.totalElements,
            "totalPages" to logsPage.totalPages,
            "currentPage" to page
        )
    }

    fun exportAuditLogCsv(
        eventType: String?,
        userId: UUID?,
        from: Instant?,
        to: Instant?,
        email: String? = null
    ): String {
        val fromDate = from ?: Instant.EPOCH
        val toDate = to ?: Instant.now()
        val logs = auditLogRepository.findAllFiltered(eventType, userId, fromDate, toDate, emailPattern(email))
        val emails = emailsOf(logs)

        val sb = StringBuilder()
        sb.appendLine("id,event_type,user_id,actor_id,ip_address,created_at,metadata,user_email,actor_email")
        for (log in logs) {
            // Metadata can hold quotes and line breaks; JSON escapes the breaks, CSV doubles the quotes.
            val metadata = mapper.writeValueAsString(log.metadata).replace("\"", "\"\"")
            sb.appendLine("${log.id},${log.eventType},${log.userId ?: ""},${log.actorId ?: ""},${log.ipAddress ?: ""},${log.createdAt},\"$metadata\"," +
                "${csvCell(emails[log.userId] ?: "")},${csvCell(emails[log.actorId] ?: "")}")
        }
        return sb.toString()
    }

    private fun emailPattern(email: String?) = if (email.isNullOrBlank()) "" else containsPattern(email.trim())

    /** Addresses of everyone the rows name; a removed account has none. */
    private fun emailsOf(logs: List<AuditLog>): Map<UUID?, String> =
        logs.flatMap { listOfNotNull(it.userId, it.actorId) }
            .distinct()
            .chunked(1000) // a query takes only so many parameters
            .flatMap { userRepository.findAllById(it) }
            .associate { it.id to it.email }

    // ── Question Reports ─────────────────────────────────────────────

    private fun reportStatus(value: String): ReportStatus =
        ReportStatus.entries.find { it.name == value.uppercase() } ?: throw ValidationException("Unknown report status")

    fun getReports(status: String, page: Int, size: Int, filters: ReportFilters = ReportFilters()): Map<String, Any> {
        val rankedPage = questionReportRepository.findRankedByStatus(
            reportStatus(status).name,
            filters.reason,
            filters.topic,
            filters.created.start,
            filters.created.end,
            PageRequest.of(page, size)
        )
        val reportsById = questionReportRepository.findAllById(rankedPage.content.map { it.id })
            .associateBy { it.id }
        val targets = reportedQuestionService.targets(reportsById.values.toList())
        val emails = userRepository.findAllById(reportsById.values.mapNotNull { it.userId }.distinct())
            .associate { it.id to it.email }
        val reports = rankedPage.content.mapNotNull { ranked ->
            reportsById[ranked.id]?.let {
                AdminReportDto.from(
                    it, ranked.matchingReports, targets.getValue(it.id), emails[it.userId]?.let(::reporterLabel)
                )
            }
        }
        return mapOf(
            "reports" to reports,
            "totalElements" to rankedPage.totalElements,
            "totalPages" to rankedPage.totalPages,
            "currentPage" to page
        )
    }

    @Transactional
    fun updateReport(reportId: UUID, status: String, reviewNotes: String?): Map<String, Any> {
        val report = questionReportRepository.findById(reportId)
            .orElseThrow { NotFoundException("Report not found: $reportId") }
        val newStatus = reportStatus(status)
        // "Fixed" must not leave the question being served.
        if (newStatus == ReportStatus.FIXED && reportedQuestionService.mayStillBeServed(report)) {
            throw ConflictException("Pull or correct the question instead")
        }
        report.status = newStatus
        reviewNotes?.let { report.reviewNotes = it }
        report.reviewedAt = Instant.now()
        report.updatedAt = Instant.now()
        questionReportRepository.save(report)
        return mapOf("report" to report, "status" to "updated")
    }

    // ── Content Cache ────────────────────────────────────────────────

    fun getContentCacheStatus(): List<ContentCacheStatusDto> {
        val now = Instant.now()
        return ContentCatalogue.SOURCES.map { source ->
            val stats = contentCacheRepository.getSourceStats(source, now)
            ContentCacheStatusDto(
                source = source,
                entryCount = stats["total"] as Long,
                expiredCount = stats["expired"] as Long? ?: 0, // a sum over no rows is null
                lastIndexedAt = stats["lastUpdated"] as Instant?,
                oldestEntry = stats["oldest"] as Instant?,
                newestEntry = stats["newest"] as Instant?
            )
        }
    }

    /** Starts a refresh in the background. Returns "refresh_triggered" or "already_running". */
    fun triggerCacheRefresh(source: String?): String {
        if (source != null && source !in ContentCatalogue.SOURCES) {
            throw ValidationException("Unknown content source: $source")
        }
        if (!contentCacheRefreshService.reserve()) return "already_running"

        logger.info("Cache refresh triggered for source: {}", source ?: "all")
        try {
            contentCacheRefreshService.refreshReserved(source)
        } catch (e: RuntimeException) {
            contentCacheRefreshService.release() // it never started
            throw e
        }
        return "refresh_triggered"
    }

    // ── KPIs ─────────────────────────────────────────────────────────

    fun getKpis(): KpiDto {
        val now = Instant.now()
        val startOfDay = now.truncatedTo(ChronoUnit.DAYS)
        val startOfWeek = now.minus(7, ChronoUnit.DAYS)

        val totalUsers = userRepository.count()
        val activeToday = userStatsRepository.countByLastActiveAtAfter(startOfDay)
        val signupsThisWeek = userRepository.countByCreatedAtAfter(startOfWeek)

        // Count audit events as proxies for API calls and errors. Chat logs its own event.
        val claudeCallsToday = listOf("CLAUDE_CALL", "CLAUDE_CHAT")
            .sumOf { auditLogRepository.countByEventTypeAndCreatedAtAfter(it, startOfDay) }
        val errorsToday = auditLogRepository.countByEventTypeAndCreatedAtAfter("ERROR", startOfDay)
        val rateLimitHits = auditLogRepository.countByEventTypeAndCreatedAtAfter("RATE_LIMIT_HIT", startOfDay)

        // Practice and exam attempts, plus case study answers
        val questionsToday = questionAttemptRepository.countByAttemptedAtGreaterThanEqual(startOfDay) +
            ngnResultRepository.countByAnsweredAtGreaterThanEqual(startOfDay)

        val avgReadiness = userStatsRepository.averageReadinessScore() ?: 0.0

        val clientErrorsToday = auditLogRepository.countByEventTypeAndCreatedAtAfter("CLIENT_ERROR", startOfDay)
        val authFailuresToday = auditLogRepository.countByEventTypeAndCreatedAtAfter("AUTH_FAILURE", startOfDay)
        val externalServiceErrorsToday = auditLogRepository.countByEventTypeAndCreatedAtAfter("EXTERNAL_SERVICE_ERROR", startOfDay)

        return KpiDto(
            totalUsers = totalUsers,
            activeUsersToday = activeToday,
            questionsAnsweredToday = questionsToday,
            claudeApiCallsToday = claudeCallsToday,
            errorCountToday = errorsToday,
            rateLimitHitsToday = rateLimitHits,
            signupsThisWeek = signupsThisWeek,
            avgReadinessScore = avgReadiness,
            clientErrorsToday = clientErrorsToday,
            authFailuresToday = authFailuresToday,
            externalServiceErrorsToday = externalServiceErrorsToday
        )
    }
}
