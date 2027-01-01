package com.nclex.studyplan

import com.nclex.audit.AuditLogger
import com.nclex.exception.ValidationException
import com.nclex.model.AuditLog
import com.nclex.model.UserStats
import com.nclex.repository.AttemptedQuestion
import com.nclex.repository.NgnResultRepository
import com.nclex.repository.QuestionAttemptRepository
import com.nclex.repository.UserStatsRepository
import com.nclex.stats.StudentAnswersLoader
import com.nclex.textbook.sharedTextbooks
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.UUID

class StudyPlanServiceTest {

    private val userStatsRepository: UserStatsRepository = mockk()
    private val questionAttemptRepository: QuestionAttemptRepository = mockk()
    private val auditLogger: AuditLogger = mockk()
    private val ngnResultRepository: NgnResultRepository = mockk()
    private val service = StudyPlanService(
        userStatsRepository, StudentAnswersLoader(questionAttemptRepository, ngnResultRepository), StudyPlanGenerator(), DrugClassMatcher(), auditLogger,
        sharedTextbooks
    )

    private val userId = UUID.randomUUID()
    private val now: Instant = Instant.parse("2026-12-22T15:00:00Z")
    private val utc = ZoneOffset.UTC

    private data class Attempt(
        override val topic: String,
        override val correct: Boolean,
        override val source: String,
        override val stem: String = "Stem",
        override val ncjmmStep: String? = "take_action",
        override val subtopic: String? = null,
        override val questionType: String = "mc",
        override val attemptedAt: Instant = Instant.parse("2026-12-20T12:00:00Z"),
        override val credit: Double = if (correct) 1.0 else 0.0
    ) : AttemptedQuestion

    @BeforeEach
    fun setUp() {
        every { ngnResultRepository.findByUserId(userId) } returns emptyList()
        every { auditLogger.log(any(), any(), any(), any(), any()) } returns AuditLog(eventType = "test")
        every { questionAttemptRepository.findRecentWithQuestion(userId, any()) } returns emptyList()
        every { questionAttemptRepository.findExamWithQuestion(userId) } returns emptyList()
        every { userStatsRepository.save(any<UserStats>()) } answers { firstArg() }
    }

    private fun givenStats(stats: UserStats?) {
        every { userStatsRepository.findByUserId(userId) } returns stats
        every { userStatsRepository.findByUserIdForUpdate(userId) } returns stats
    }

    private fun givenAttempts(attempts: List<AttemptedQuestion>) {
        every { questionAttemptRepository.findRecentWithQuestion(userId, any()) } returns attempts
        every { questionAttemptRepository.findExamWithQuestion(userId) } returns attempts.filter { it.source == "exam" }
    }

    private fun entry(correct: Boolean = false): Map<String, Any> = mapOf(
        "topic" to "Management of Care",
        "correct" to correct,
        "timestamp" to "2026-12-20T12:00:00.000Z",
        "ncjmmStep" to "take_action"
    )

    // ── getPlan ─────────────────────────────────────────────────────

    @Test
    fun `a student without stats gets a starter plan with the default study time`() {
        givenStats(null)

        val plan = service.getPlan(userId, utc)

        assertThat(plan.examStatus).isEqualTo(ExamDateStatus.NOT_SET)
        assertThat(plan.dailyStudyMinutes).isEqualTo(30)
        assertThat(plan.enoughHistory).isFalse()
        assertThat(plan.items).isNotEmpty()
    }

    @Test
    fun `practice history and exam attempts both count, and practice attempts are not counted twice`() {
        givenStats(UserStats(userId = userId, history = List(6) { entry() }))
        givenAttempts(
            List(6) { Attempt("Management of Care", correct = false, source = "practice") } +
            List(4) { Attempt("Management of Care", correct = true, source = "exam") }
        )

        val plan = service.getPlan(userId, utc, now)

        val item = plan.items.first()
        assertThat(item.topic).isEqualTo("Management of Care")
        assertThat(item.correct).isEqualTo(4.0)
        assertThat(item.answered).isEqualTo(10)
        assertThat(plan.weakestStep).isEqualTo(Accuracy("take_action", 4.0, 10))
    }

    @Test
    fun `history entries that cannot be read are skipped`() {
        givenStats(
            UserStats(
                userId = userId,
                history = listOf(
                    entry(),
                    entry() - "topic",
                    entry() - "correct",
                    entry() - "timestamp",
                    entry() + ("timestamp" to "yesterday")
                )
            )
        )

        assertThat(service.getPlan(userId, utc, now).items.first().answered).isEqualTo(1)
    }

    @Test
    fun `drug classes come from pharmacology questions of both practice and exams`() {
        givenStats(UserStats(userId = userId))
        val stem = "A client takes metoprolol."
        givenAttempts(
            List(3) { Attempt("Pharmacological Therapies", correct = false, source = "practice", stem = stem) } +
            List(2) { Attempt("Pharmacological and Parenteral Therapies", correct = true, source = "exam", stem = stem) } +
            Attempt("Pharmacological Therapies", correct = false, source = "practice", stem = "No drug here") +
            Attempt("Management of Care", correct = false, source = "practice", stem = stem)
        )

        val pharmacology = service.getPlan(userId, utc, now).items.single { it.topic == "Pharmacological Therapies" }

        assertThat(pharmacology.focusAreas).containsExactly(Accuracy("Beta-Blockers", 2.0, 5))
    }

    @Test
    fun `the saved sub-topic names the area in any category, ahead of a drug in the stem`() {
        givenStats(UserStats(userId = userId))
        fun missed(topic: String, subtopic: String, stem: String = "Stem") =
            List(5) { Attempt(topic, correct = false, source = "practice", stem = stem, subtopic = subtopic) }
        givenAttempts(
            missed("Management of Care", "Delegation") +
            missed("Pharmacological Therapies", "Heart failure drugs", stem = "A client takes metoprolol.")
        )

        val areas = service.getPlan(userId, utc, now).items.associate { item -> item.topic to item.focusAreas.map { it.name } }

        assertThat(areas["Management of Care"]).containsExactly("Delegation")
        assertThat(areas["Pharmacological Therapies"]).containsExactly("Heart failure drugs")
    }

    // ── reading ─────────────────────────────────────────────────────

    private fun readingFor(topic: String, vararg subtopics: Pair<String, Int>): String? {
        givenStats(UserStats(userId = userId))
        // Each of the named areas has that many right answers out of five.
        givenAttempts(subtopics.flatMap { (subtopic, right) ->
            List(5) { Attempt(topic, correct = it < right, source = "exam", subtopic = subtopic) }
        })
        val item = service.getPlan(userId, utc, now).items.single { it.topic == topic }
        return item.reading?.let { "${it.bookKey} ${it.title.substringBefore(' ')}" }
    }

    @Test
    fun `the reading is on the weakest area`() {
        assertThat(readingFor("Management of Care", "Advocacy" to 2, "Delegation" to 0)).isEqualTo("management 3.4")
    }

    @Test
    fun `an area the books don't cover is passed over for the next one`() {
        assertThat(readingFor("Basic Care and Comfort", "Personal Hygiene" to 0, "Constipation" to 1))
            .isEqualTo("fundamentals 16.6")
    }

    @Test
    fun `with no covered area the reading is the topic's overview`() {
        assertThat(readingFor("Management of Care", "Zzyzx qwertyuiop" to 0)).isEqualTo("management 2.3")
    }

    @Test
    fun `a starter plan reads each topic's overview`() {
        givenStats(null)

        val items = service.getPlan(userId, utc).items

        assertThat(items).allSatisfy { assertThat(it.reading).isEqualTo(sharedTextbooks.overview(it.topic).first()) }
    }

    // ── updatePreferences ───────────────────────────────────────────

    @Test
    fun `saves the preferences and returns the plan rebuilt with them`() {
        val stats = UserStats(userId = userId)
        givenStats(stats)

        val plan = service.updatePreferences(userId, LocalDate.parse("2027-01-01"), 90, utc, now)

        assertThat(plan.daysToExam).isEqualTo(10)
        assertThat(plan.dailyQuestionGoal).isEqualTo(60)
        verify {
            userStatsRepository.save(match<UserStats> {
                it.examDate == LocalDate.parse("2027-01-01") && it.dailyStudyMinutes == 90 && it.updatedAt == now
            })
            auditLogger.log(eventType = "STUDY_PREFERENCES_UPDATED", userId = userId)
        }
    }

    @Test
    fun `a null exam date clears the saved one, and missing stats are created`() {
        givenStats(null)

        val plan = service.updatePreferences(userId, null, 15, utc)

        assertThat(plan.examStatus).isEqualTo(ExamDateStatus.NOT_SET)
        verify { userStatsRepository.save(match<UserStats> { it.userId == userId && it.examDate == null }) }
    }

    @Test
    fun `rejects a study time that is not offered`() {
        assertThatThrownBy { service.updatePreferences(userId, null, 45, utc, now) }
            .isInstanceOf(ValidationException::class.java)
    }

    @Test
    fun `rejects a past exam date, going by the student's day`() {
        givenStats(UserStats(userId = userId))
        val date = LocalDate.parse("2026-12-22")

        assertThat(service.updatePreferences(userId, date, 30, utc, now).examStatus).isEqualTo(ExamDateStatus.TODAY)

        givenStats(UserStats(userId = userId))
        assertThatThrownBy { service.updatePreferences(userId, date, 30, ZoneId.of("Pacific/Kiritimati"), now) }
            .isInstanceOf(ValidationException::class.java)
    }

    @Test
    fun `the study time can change while an old exam date is still saved`() {
        val past = LocalDate.parse("2026-12-01")
        givenStats(UserStats(userId = userId, examDate = past))

        val plan = service.updatePreferences(userId, past, 60, utc, now)

        assertThat(plan.examStatus).isEqualTo(ExamDateStatus.PAST)
        assertThat(plan.dailyStudyMinutes).isEqualTo(60)
    }
}
