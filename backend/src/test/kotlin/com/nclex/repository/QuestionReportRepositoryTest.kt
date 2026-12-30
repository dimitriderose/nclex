package com.nclex.repository

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.nclex.model.QuestionReport
import com.nclex.model.ReportStatus
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest
import org.springframework.boot.test.autoconfigure.orm.jpa.TestEntityManager
import org.springframework.data.domain.PageRequest
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.time.Instant
import java.util.UUID

@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Testcontainers
class QuestionReportRepositoryTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")
            .withDatabaseName("nclex_test")
            .withUsername("nclex")
            .withPassword("nclex")

        @JvmStatic
        @DynamicPropertySource
        fun registerProperties(registry: DynamicPropertyRegistry) {
            registry.add("spring.datasource.url", postgres::getJdbcUrl)
            registry.add("spring.datasource.username", postgres::getUsername)
            registry.add("spring.datasource.password", postgres::getPassword)
            registry.add("spring.flyway.enabled") { "true" }
            registry.add("spring.jpa.hibernate.ddl-auto") { "validate" }
        }
    }

    @Autowired
    private lateinit var entityManager: TestEntityManager

    @Autowired
    private lateinit var questionReportRepository: QuestionReportRepository

    private val users = List(3) { UUID.randomUUID() }
    private val base = Instant.parse("2026-01-01T00:00:00Z")

    @BeforeEach
    fun seedUsers() {
        users.forEach { id ->
            entityManager.entityManager.createNativeQuery(
                "INSERT INTO users (id, email, password_hash) VALUES (:id, :email, 'hash')"
            ).setParameter("id", id).setParameter("email", "$id@example.com").executeUpdate()
        }
    }

    private fun ranked(status: String, page: PageRequest) = questionReportRepository.findRankedByStatus(
        status, null, null, Instant.EPOCH, Instant.parse("9999-01-01T00:00:00Z"), page
    )

    private fun report(
        user: Int = 0,
        stem: String = "Stem",
        scenario: String? = null,
        reason: String = "Wrong rationale",
        status: ReportStatus = ReportStatus.PENDING,
        age: Long = 0,
        notes: String? = null
    ): UUID {
        val data = buildMap<String, Any> {
            put("stem", stem)
            scenario?.let { put("scenario", it) }
        }
        val saved = questionReportRepository.saveAndFlush(
            QuestionReport(
                userId = users[user],
                questionTopic = "Pharmacology",
                questionData = data,
                reportReason = reason,
                status = status,
                userNotes = notes,
                createdAt = base.minusSeconds(age)
            )
        )
        return saved.id
    }

    private fun counts(status: ReportStatus = ReportStatus.PENDING): Map<UUID, Long> =
        ranked(status.name, PageRequest.of(0, 50))
            .content.associate { it.id to it.matchingReports }

    @Test
    fun `groups open reports by distinct user`() {
        val first = report(user = 0)
        val repeat = report(user = 0)
        val second = report(user = 1)
        val reviewed = report(user = 2, status = ReportStatus.REVIEWED)

        assertThat(counts()).isEqualTo(mapOf(first to 3L, repeat to 3L, second to 3L))
        assertThat(counts(ReportStatus.REVIEWED)).isEqualTo(mapOf(reviewed to 3L))
    }

    @Test
    fun `different reason, stem or scenario is not grouped`() {
        val plain = report(user = 0)
        val otherReason = report(user = 1, reason = "Outdated information")
        val otherStem = report(user = 1, stem = "Another stem")
        val scenarioA = report(user = 1, scenario = "A")
        val scenarioB = report(user = 2, scenario = "B")

        assertThat(counts()).isEqualTo(
            listOf(plain, otherReason, otherStem, scenarioA, scenarioB).associateWith { 1L }
        )
    }

    @Test
    fun `reports sharing stem and scenario are grouped`() {
        val one = report(user = 0, scenario = "A")
        val two = report(user = 1, scenario = "A")

        assertThat(counts()).isEqualTo(mapOf(one to 2L, two to 2L))
    }

    @Test
    fun `dismissed and fixed reports are not counted`() {
        val open = report(user = 0)
        val dismissed = report(user = 1, status = ReportStatus.DISMISSED)
        report(user = 2, status = ReportStatus.FIXED)
        val lonely = report(user = 1, stem = "Closed only", status = ReportStatus.DISMISSED)

        assertThat(counts()).isEqualTo(mapOf(open to 1L))
        assertThat(counts(ReportStatus.DISMISSED)).isEqualTo(mapOf(dismissed to 1L, lonely to 0L))
    }

    @Test
    fun `orders by match count then newest across pages`() {
        val newestSingle = report(stem = "Single new", age = 0)
        val oldestSingle = report(stem = "Single old", age = 100)
        val tripleA = report(user = 0, stem = "Triple", age = 500)
        val tripleB = report(user = 1, stem = "Triple", age = 400)
        val tripleC = report(user = 2, stem = "Triple", age = 600)
        val pairA = report(user = 0, stem = "Pair", age = 10)
        val pairB = report(user = 1, stem = "Pair", age = 20)

        val pages = (0..3).map {
            ranked("PENDING", PageRequest.of(it, 2))
        }

        assertThat(pages.flatMap { page -> page.content.map { it.id } })
            .containsExactly(tripleB, tripleA, tripleC, pairA, pairB, newestSingle, oldestSingle)
        assertThat(pages.first().totalElements).isEqualTo(7)
        assertThat(pages.first().totalPages).isEqualTo(4)
    }

    private fun duplicate(
        user: Int = 0,
        stem: String = "Stem",
        scenario: String? = null,
        reason: String = "Wrong rationale",
        notes: String? = null
    ): UUID? {
        val data = buildMap<String, Any> {
            put("stem", stem)
            scenario?.let { put("scenario", it) }
        }
        return questionReportRepository.findPendingDuplicate(
            users[user], reason, notes, jacksonObjectMapper().writeValueAsString(data)
        )?.id
    }

    @Test
    fun `finds a pending duplicate with null notes and scenario`() {
        val id = report()

        assertThat(duplicate()).isEqualTo(id)
        assertThat(duplicate(notes = "Notes")).isNull()
        assertThat(duplicate(scenario = "A")).isNull()
    }

    @Test
    fun `finds a pending duplicate with non-null notes and scenario`() {
        val id = report(scenario = "A", notes = "Notes")

        assertThat(duplicate(scenario = "A", notes = "Notes")).isEqualTo(id)
        assertThat(duplicate(scenario = "A", notes = "Other notes")).isNull()
        assertThat(duplicate(scenario = "A")).isNull()
        assertThat(duplicate(scenario = "B", notes = "Notes")).isNull()
        assertThat(duplicate(notes = "Notes")).isNull()
    }

    @Test
    fun `another user, reason or stem is not a duplicate`() {
        report()

        assertThat(duplicate(user = 1)).isNull()
        assertThat(duplicate(reason = "Outdated information")).isNull()
        assertThat(duplicate(stem = "Another stem")).isNull()
    }

    @Test
    fun `non-pending reports are not duplicates`() {
        ReportStatus.entries.filter { it != ReportStatus.PENDING }.forEach { report(status = it) }

        assertThat(duplicate()).isNull()
    }

    @Test
    fun `returns only the newest of several pending duplicates`() {
        report(age = 100)
        val newest = report(age = 0)

        assertThat(duplicate()).isEqualTo(newest)
    }
}
