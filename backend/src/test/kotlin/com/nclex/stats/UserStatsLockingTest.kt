package com.nclex.stats

import com.nclex.scheduled.ReadinessSnapshotService
import com.nclex.studyplan.StudyPlanService
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.mock.web.MockHttpServletRequest
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.support.TransactionTemplate
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

/** Writers of user_stats rewrite the whole row, so they have to take turns on it. */
@SpringBootTest(properties = ["nclex.account-deletion.cron=-", "nclex.snapshot.cron=-"])
@Testcontainers
class UserStatsLockingTest {

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:16-alpine")

        @JvmStatic
        @DynamicPropertySource
        fun registerProperties(registry: DynamicPropertyRegistry) {
            registry.add("spring.datasource.url", postgres::getJdbcUrl)
            registry.add("spring.datasource.username", postgres::getUsername)
            registry.add("spring.datasource.password", postgres::getPassword)
        }
    }

    @Autowired private lateinit var jdbc: JdbcTemplate
    @Autowired private lateinit var controller: UserStatsController
    @Autowired private lateinit var studyPlanService: StudyPlanService
    @Autowired private lateinit var snapshotService: ReadinessSnapshotService
    @Autowired private lateinit var transactionManager: PlatformTransactionManager

    private fun newStudent(): UUID {
        val userId = UUID.randomUUID()
        jdbc.update("INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'hash')", userId, "$userId@example.com")
        jdbc.update("INSERT INTO user_stats (user_id, last_active_at) VALUES (?, now())", userId)
        return userId
    }

    @Test
    fun `a history append and a preferences save made at once both survive`() {
        val userId = newStudent()
        val examDate = LocalDate.now().plusDays(30)
        val request = MockHttpServletRequest().apply { setAttribute("userId", userId) }
        lateinit var append: CompletableFuture<*>

        TransactionTemplate(transactionManager).executeWithoutResult {
            studyPlanService.updatePreferences(userId, examDate, 90, ZoneOffset.UTC)
            append = CompletableFuture.supplyAsync {
                controller.appendHistory(mapOf("topic" to "Management of Care", "correct" to true), request)
            }
            Thread.sleep(500)
            assertThat(append).isNotDone()
        }
        append.get(10, TimeUnit.SECONDS)

        val row = jdbc.queryForMap(
            "SELECT exam_date, daily_study_minutes, jsonb_array_length(history) AS answers FROM user_stats WHERE user_id = ?",
            userId
        )
        assertThat(row["exam_date"].toString()).isEqualTo(examDate.toString())
        assertThat(row["daily_study_minutes"]).isEqualTo(90)
        assertThat(row["answers"]).isEqualTo(1)
    }

    @Test
    fun `one student's failing snapshot does not stop the others'`() {
        val students = List(3) { newStudent() }
        // Enough answers to unlock the score, so each student is due a snapshot.
        val answers = List(50) {
            val topic = ReadinessScoreService.NCLEX_WEIGHTS.keys.elementAt(it % 3)
            """{"topic": "$topic", "correct": true, "timestamp": "${Instant.now()}"}"""
        }.joinToString(prefix = "[", postfix = "]")
        students.forEach { jdbc.update("UPDATE user_stats SET history = ?::jsonb WHERE user_id = ?", answers, it) }
        val failing = students[1]
        jdbc.execute(
            """
            CREATE FUNCTION refuse_snapshot() RETURNS trigger AS
            'BEGIN IF NEW.user_id = ''$failing'' THEN RAISE EXCEPTION ''refused''; END IF; RETURN NEW; END'
            LANGUAGE plpgsql
            """
        )
        jdbc.execute(
            "CREATE TRIGGER refuse_snapshot BEFORE INSERT ON readiness_snapshots FOR EACH ROW EXECUTE FUNCTION refuse_snapshot()"
        )
        try {
            snapshotService.generateDailySnapshots()
        } finally {
            jdbc.execute("DROP TRIGGER refuse_snapshot ON readiness_snapshots")
            jdbc.execute("DROP FUNCTION refuse_snapshot()")
        }

        val saved = jdbc.queryForList("SELECT user_id FROM readiness_snapshots", UUID::class.java)
        assertThat(saved).contains(students[0], students[2]).doesNotContain(failing)
    }
}
