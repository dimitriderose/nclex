package com.nclex.studyplan

import com.nclex.stats.AnsweredQuestion
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.CsvSource
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit

class StudyPlanGeneratorTest {

    private val generator = StudyPlanGenerator()
    private val now: Instant = Instant.parse("2026-12-22T15:00:00Z")
    private val yesterday = now.minus(1, ChronoUnit.DAYS)

    private fun answers(
        topic: String,
        correct: Int,
        total: Int,
        at: Instant = yesterday,
        step: String? = null
    ) = List(total) { AnsweredQuestion(topic, if (it < correct) 1.0 else 0.0, at, step) }

    private fun plan(
        answers: List<AnsweredQuestion> = emptyList(),
        focus: List<FocusAnswer> = emptyList(),
        examDate: LocalDate? = null,
        minutes: Int = 60,
        zone: ZoneId = ZoneOffset.UTC
    ) = generator.generate(answers, focus, examDate, minutes, now, zone)

    // ── Ranking ─────────────────────────────────────────────────────

    @Test
    fun `weak topics come first, then barely practised ones, and strong ones last`() {
        val plan = plan(
            minutes = 90,
            answers = answers("Psychosocial Integrity", 5, 10) +
                answers("Management of Care", 7, 10) +
                answers("Safety and Infection Control", 9, 10) +
                answers("Health Promotion and Maintenance", 9, 10) +
                answers("Basic Care and Comfort", 9, 10) +
                answers("Reduction of Risk Potential", 9, 10) +
                answers("Physiological Adaptation", 10, 10)
        )

        assertThat(plan.items.map { it.topic to it.level }).containsExactly(
            "Psychosocial Integrity" to PlanLevel.PRIORITY,
            "Pharmacological Therapies" to PlanLevel.EXPLORE,
            "Management of Care" to PlanLevel.REINFORCE,
            "Safety and Infection Control" to PlanLevel.REVIEW
        )
    }

    @Test
    fun `equally weak topics are ordered by exam weight`() {
        val plan = plan(answers("Basic Care and Comfort", 4, 10) + answers("Management of Care", 4, 10))

        assertThat(plan.items.take(2).map { it.topic }).containsExactly("Management of Care", "Basic Care and Comfort")
    }

    @ParameterizedTest
    @CsvSource("29,PRIORITY", "30,REINFORCE", "39,REINFORCE", "40,REVIEW")
    fun `under 60 percent is a priority and 80 percent is strong`(correctOf50: Int, level: PlanLevel) {
        val everythingElse = listOf(
            "Pharmacological Therapies", "Safety and Infection Control", "Health Promotion and Maintenance",
            "Psychosocial Integrity", "Basic Care and Comfort", "Reduction of Risk Potential", "Physiological Adaptation"
        ).flatMap { answers(it, 10, 10) }

        val item = plan(answers("Management of Care", correctOf50, 50) + everythingElse).items.first()

        assertThat(item.topic).isEqualTo("Management of Care")
        assertThat(item.level).isEqualTo(level)
    }

    @Test
    fun `accuracy covers the 50 most recent answers so improvement shows`() {
        val old = answers("Management of Care", 0, 50, at = now.minus(30, ChronoUnit.DAYS))
        val recent = answers("Management of Care", 25, 50)

        val item = plan(old + recent).items.first()

        assertThat(item.accuracyPercent).isEqualTo(50)
        assertThat(item.answered).isEqualTo(50)
    }

    // ── Too little history ──────────────────────────────────────────

    @Test
    fun `without history the plan starts with the topics that weigh most`() {
        val plan = plan()

        assertThat(plan.enoughHistory).isFalse()
        assertThat(plan.items.map { it.topic }.take(2)).containsExactly("Management of Care", "Pharmacological Therapies")
        assertThat(plan.items).allSatisfy {
            assertThat(it.level).isEqualTo(PlanLevel.EXPLORE)
            assertThat(it.accuracyPercent).isNull()
        }
        assertThat(plan.weakestStep).isNull()
    }

    @Test
    fun `nine answers in a topic are too few for an accuracy, ten are enough`() {
        assertThat(plan(answers("Management of Care", 0, 9)).enoughHistory).isFalse()
        assertThat(plan(answers("Management of Care", 0, 10)).enoughHistory).isTrue()
    }

    // ── Time budget ─────────────────────────────────────────────────

    @ParameterizedTest
    @CsvSource("15,5;5,15", "30,10;5;5,30", "60,20;15;5,60", "90,25;20;10;5,90")
    fun `question counts fill the daily study time and favour the first topic`(minutes: Int, counts: String, estimate: Int) {
        val plan = plan(minutes = minutes)

        assertThat(plan.items.map { it.questionCount }).isEqualTo(counts.split(";").map { it.toInt() })
        assertThat(plan.estimatedMinutes).isEqualTo(estimate).isLessThanOrEqualTo(minutes)
    }

    @Test
    fun `questions answered today are taken off the plan`() {
        val plan = plan(answers("Management of Care", 3, 8, at = now), minutes = 30)

        assertThat(plan.answeredToday).isEqualTo(8)
        assertThat(plan.items.first().topic).isEqualTo("Management of Care")
        assertThat(plan.items.first().questionCount).isEqualTo(2)
        assertThat(plan.items.sumOf { it.questionCount }).isEqualTo(12)
    }

    @Test
    fun `practice outside the plan shortens it from the end`() {
        val plan = plan(answers("Basic Care and Comfort", 9, 9, at = now), minutes = 30)

        assertThat(plan.items.map { it.questionCount }).containsExactly(10, 1)
    }

    @Test
    fun `the plan is empty once the daily goal is reached`() {
        val plan = plan(answers("Management of Care", 5, 25, at = now), minutes = 30)

        assertThat(plan.items).isEmpty()
        assertThat(plan.estimatedMinutes).isZero()
    }

    @Test
    fun `a finished session changes which topic comes first`() {
        val before = answers("Management of Care", 5, 10) + answers("Physiological Adaptation", 5, 10)
        val session = answers("Management of Care", 20, 20, at = now)

        assertThat(plan(before).items.first().topic).isEqualTo("Management of Care")
        assertThat(plan(before + session).items.first().topic).isEqualTo("Physiological Adaptation")
    }

    @Test
    fun `today is the student's day, not the UTC day`() {
        // 04:00 UTC on the 22nd is still the evening of the 21st in New York.
        val answered = answers("Management of Care", 1, 1, at = Instant.parse("2026-12-22T04:00:00Z"))

        assertThat(plan(answered).answeredToday).isEqualTo(1)
        assertThat(plan(answered, zone = ZoneId.of("America/New_York")).answeredToday).isZero()
    }

    // ── Exam date ───────────────────────────────────────────────────

    @ParameterizedTest
    @CsvSource("2027-01-01,UPCOMING,10", "2026-12-23,UPCOMING,1", "2026-12-22,TODAY,0", "2026-12-21,PAST,", ",NOT_SET,")
    fun `exam status and days left`(examDate: LocalDate?, status: ExamDateStatus, days: Long?) {
        val plan = plan(examDate = examDate)

        assertThat(plan.examStatus).isEqualTo(status)
        assertThat(plan.daysToExam).isEqualTo(days)
        assertThat(plan.items).isNotEmpty()
    }

    // ── NCJMM and drug classes ──────────────────────────────────────

    @Test
    fun `reports the weakest clinical judgment step that has enough answers`() {
        val plan = plan(
            answers("Management of Care", 4, 10, step = "prioritize_hypotheses") +
                answers("Management of Care", 6, 10, step = "take_action") +
                answers("Management of Care", 0, 9, step = "analyze_cues") +
                answers("Management of Care", 0, 10, step = "not_a_step")
        )

        assertThat(plan.weakestStep).isEqualTo(Accuracy("prioritize_hypotheses", 4.0, 10))
        assertThat(plan.weakestStep!!.percent).isEqualTo(40)
    }

    @Test
    fun `no weakest step when every step is strong`() {
        assertThat(plan(answers("Management of Care", 9, 10, step = "take_action")).weakestStep).isNull()
    }

    @Test
    fun `each topic names its two weakest areas with enough answers`() {
        fun inArea(topic: String, area: String, correct: Int, total: Int) =
            List(total) { FocusAnswer(topic, area, if (it < correct) 1.0 else 0.0) }
        val pharmacology = "Pharmacological Therapies"

        val plan = plan(
            focus = inArea(pharmacology, "Diuretics", 3, 5) + inArea(pharmacology, "Beta-Blockers", 1, 5) +
                inArea(pharmacology, "Insulin", 2, 5) + inArea(pharmacology, "Opioids", 5, 5) +
                inArea(pharmacology, "SSRIs", 0, 4) + inArea("Management of Care", "Delegation", 2, 6)
        )

        val areas = plan.items.associate { item -> item.topic to item.focusAreas.map { it.name } }
        assertThat(areas[pharmacology]).containsExactly("Beta-Blockers", "Insulin")
        assertThat(areas["Management of Care"]).containsExactly("Delegation")
        assertThat(areas["Physiological Adaptation"]).isEmpty()
    }

    @Test
    fun `spelling variants of an area count together`() {
        val plan = plan(
            focus = List(3) { FocusAnswer("Management of Care", "Beta-Blockers", 0.0) } +
                List(2) { FocusAnswer("Management of Care", "beta blockers", 1.0) }
        )

        assertThat(plan.items.first().focusAreas).containsExactly(Accuracy("Beta-Blockers", 2.0, 5))
    }

    @Test
    fun `an area is judged on its latest answers, so a mastered one drops off`() {
        // Newest first, as the attempts are loaded.
        val focus = List(30) { FocusAnswer("Management of Care", "Delegation", 1.0) } +
            List(20) { FocusAnswer("Management of Care", "Delegation", 0.0) }

        assertThat(plan(focus = focus).items.first().focusAreas).isEmpty()
        assertThat(plan(focus = focus.reversed()).items.first().focusAreas)
            .containsExactly(Accuracy("Delegation", 0.0, 20))
    }

    @Test
    fun `accuracy of nothing is zero percent`() {
        assertThat(Accuracy("Management of Care", 0.0, 0).percent).isZero()
    }

    @Test
    fun `the first answered day is the student's day of the oldest answer up to today`() {
        val answers = listOf(
            AnsweredQuestion("Management of Care", 1.0, Instant.parse("2026-12-10T03:00:00Z")),
            AnsweredQuestion("Management of Care", 1.0, yesterday),
            // A client clock can put practice history in the future.
            AnsweredQuestion("Management of Care", 1.0, Instant.parse("2026-12-30T12:00:00Z"))
        )

        assertThat(plan(answers).firstAnsweredOn).isEqualTo(LocalDate.parse("2026-12-10"))
        assertThat(plan(answers, zone = ZoneId.of("America/New_York")).firstAnsweredOn)
            .isEqualTo(LocalDate.parse("2026-12-09"))
        assertThat(plan(answers.takeLast(1)).firstAnsweredOn).isNull()
        assertThat(plan().firstAnsweredOn).isNull()
    }
}
