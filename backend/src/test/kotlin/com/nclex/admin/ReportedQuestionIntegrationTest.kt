package com.nclex.admin

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.exam.ExamSimulationService
import com.nclex.flashcard.hashRationale
import com.nclex.model.FlagCategory
import com.nclex.model.FlaggedQuestion
import com.nclex.repository.FlaggedQuestionRepository
import com.nclex.model.GeneratedQuestion
import com.nclex.ngn.NGNCaseStudyService
import com.nclex.ngn.NGNCaseLibrary
import com.nclex.repository.GeneratedQuestionRepository
import jakarta.servlet.http.Cookie
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.http.HttpMethod
import org.springframework.http.MediaType
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.TransactionDefinition
import org.springframework.transaction.support.TransactionTemplate
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.time.Instant
import java.util.UUID

/** Reported questions through the real application context, security chain and PostgreSQL. */
@SpringBootTest(properties = ["nclex.account-deletion.cron=-", "nclex.snapshot.cron=-", "nclex.answer-check.batch-size=0"])
@AutoConfigureMockMvc
@Testcontainers
class ReportedQuestionIntegrationTest {

    companion object {
        private var clients = 0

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

    @Autowired private lateinit var mvc: MockMvc
    @Autowired private lateinit var jdbc: JdbcTemplate
    @Autowired private lateinit var json: ObjectMapper
    @Autowired private lateinit var questions: GeneratedQuestionRepository
    @Autowired private lateinit var exams: ExamSimulationService
    @Autowired private lateinit var caseStudies: NGNCaseStudyService
    @Autowired private lateinit var caseLibrary: NGNCaseLibrary
    @Autowired private lateinit var flags: FlaggedQuestionRepository
    @Autowired private lateinit var transactions: PlatformTransactionManager

    private lateinit var admin: Array<Cookie>
    private lateinit var student: Array<Cookie>
    private lateinit var studentId: UUID

    @BeforeEach
    fun setUp() {
        jdbc.update("DELETE FROM question_reports")
        jdbc.update("DELETE FROM pulled_case_studies")
        jdbc.update("DELETE FROM flagged_questions")
        jdbc.update("DELETE FROM withdrawn_rationales")
        jdbc.update("DELETE FROM question_attempts")
        jdbc.update("DELETE FROM generated_questions")
        val (adminEmail, _) = register()
        jdbc.update("UPDATE users SET role = 'ADMIN' WHERE email = ?", adminEmail)
        admin = call(HttpMethod.POST, "/api/auth/login", null, mapOf("email" to adminEmail, "password" to "password123"))
            .cookies
        val (email, cookies) = register()
        student = cookies
        studentId = userId(email)
    }

    private data class Reply(val status: Int, val body: JsonNode, val cookies: Array<Cookie>)

    // Each request comes from its own address, so per-IP limits don't couple the tests.
    private fun call(method: HttpMethod, url: String, cookies: Array<Cookie>?, body: Any? = null): Reply {
        val builder = request(method, url).header("X-Real-IP", "10.1.${clients / 250}.${++clients % 250}")
        if (cookies != null) builder.cookie(*cookies)
        if (body != null) builder.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))
        val response = mvc.perform(builder).andReturn().response
        val text = response.contentAsString
        return Reply(response.status, json.readTree(text.ifEmpty { "null" }), response.cookies)
    }

    private fun register(): Pair<String, Array<Cookie>> {
        val email = "${UUID.randomUUID()}@example.com"
        val reply = call(HttpMethod.POST, "/api/auth/register", null, mapOf("email" to email, "password" to "password123", "ageConfirmed" to true))
        assertThat(reply.status).isEqualTo(200)
        return email to reply.cookies
    }

    private fun userId(email: String) = jdbc.queryForObject("SELECT id FROM users WHERE email = ?", UUID::class.java, email)!!

    private fun options(correct: String = "a") =
        listOf("a", "b").map { mapOf("id" to it, "text" to "Option $it", "isCorrect" to (it == correct)) }

    private fun question(
        stem: String = "Stem ${UUID.randomUUID()}",
        type: String = "mc",
        topic: String = "Pharmacology",
        answerCheck: String = "passed",
        calculation: Map<String, Any>? = null
    ): GeneratedQuestion = questions.save(
        GeneratedQuestion(
            topic = topic,
            questionType = type,
            difficulty = "medium",
            stem = stem,
            options = if (type == "dosage") emptyList() else options(),
            correctAnswer = buildMap {
                put("correctOptionIds", if (type == "dosage") emptyList<String>() else listOf("a"))
                calculation?.let { put("calculation", it) }
            },
            rationale = "Because",
            contentHash = UUID.randomUUID().toString(),
            answerCheck = answerCheck
        )
    )

    private fun copyOf(question: GeneratedQuestion) = mapOf(
        "id" to question.id.toString(),
        "stem" to question.stem,
        "options" to question.options,
        "rationale" to question.rationale
    )

    private fun report(data: Map<String, Any?>, status: String = "PENDING", reporter: UUID = studentId): UUID {
        val id = UUID.randomUUID()
        jdbc.update(
            """INSERT INTO question_reports (id, user_id, question_topic, report_reason, question_data, status)
               VALUES (?, ?, 't', 'Other', ?::jsonb, ?)""",
            id, reporter, json.writeValueAsString(data), status
        )
        return id
    }

    private fun reportRow(id: UUID) = jdbc.queryForMap("SELECT * FROM question_reports WHERE id = ?", id)

    private fun pull(id: UUID, notes: String? = null) =
        call(HttpMethod.POST, "/api/admin/reports/$id/pull", admin, notes?.let { mapOf("reviewNotes" to it) })

    private fun restore(id: UUID) = call(HttpMethod.POST, "/api/admin/reports/$id/restore", admin)

    private fun correct(id: UUID, body: Map<String, Any?>) =
        call(HttpMethod.PUT, "/api/admin/reports/$id/question", admin, body)

    private fun correction(correct: String = "b") = mapOf<String, Any?>(
        "stem" to "  Corrected stem  ",
        "options" to options(correct).map { it + ("text" to " New ${it["id"]} ") },
        "rationale" to "Corrected rationale",
        "calculation" to null,
        "reviewNotes" to "Fixed the key"
    )

    private fun listed(status: String = "PENDING"): Map<String, JsonNode> =
        call(HttpMethod.GET, "/api/admin/reports?status=$status&size=100", admin).body["reports"]
            .associateBy { it["id"].asText() }

    private fun events(type: String): List<JsonNode> =
        jdbc.queryForList("SELECT metadata::text FROM audit_log WHERE event_type = ? ORDER BY created_at", String::class.java, type)
            .map { json.readTree(it) }

    private fun servable(question: GeneratedQuestion) = questions
        .findUnattemptedForUser(listOf(question.topic), question.questionType, "medium", studentId, 100, emptyArray(), null, null)
        .map { it.id }

    @Test
    fun `the list says what each report is about, whatever the student sent`() {
        val bank = question()
        val unchecked = question(answerCheck = "unchecked")
        val template = caseLibrary.cases.first()
        val same = report(copyOf(bank))
        val examCopy = report(
            copyOf(bank) + mapOf(
                "options" to bank.options.map { mapOf("id" to it["id"], "text" to it["text"]) },
                "correctAnswer" to mapOf("correctOptionIds" to listOf("a"))
            )
        )
        val changed = report(copyOf(bank) + ("options" to options("b")))
        val notPassed = report(copyOf(unchecked))
        val builtIn = report(mapOf("id" to template.questions.first().id, "stem" to "p", "caseTitle" to template.title))
        val junk = listOf(
            mapOf("stem" to "s"),
            mapOf("stem" to "s", "id" to 5, "caseTitle" to listOf(1)),
            mapOf("stem" to "s", "id" to mapOf("a" to 1)),
            mapOf("stem" to "s", "id" to "q1", "caseTitle" to "made up"),
            mapOf("stem" to "s", "id" to UUID.randomUUID().toString(), "options" to "no")
        ).map { report(it) }
        val junkBank = report(
            mapOf("id" to bank.id.toString(), "stem" to bank.stem, "rationale" to "Because",
                "options" to listOf(1, null, "x"), "correctAnswer" to 3)
        )

        val targets = listed().mapValues { it.value["target"] }
        fun target(id: UUID) = targets.getValue(id.toString())

        assertThat(target(same)["kind"].asText()).isEqualTo("BANK")
        assertThat(target(same)["inUse"].asBoolean()).isTrue()
        assertThat(target(same)["pulled"].asBoolean()).isFalse()
        assertThat(target(same)["changedSinceReport"].asBoolean()).isFalse()
        assertThat(target(same)["question"]["options"][0]["isCorrect"].asBoolean()).isTrue()
        assertThat(target(same)["question"]["calculation"].isNull).isTrue()
        assertThat(target(examCopy)["changedSinceReport"].asBoolean()).isFalse()
        assertThat(target(changed)["changedSinceReport"].asBoolean()).isTrue()
        assertThat(target(junkBank)["changedSinceReport"].asBoolean()).isTrue()
        assertThat(target(notPassed)["inUse"].asBoolean()).isFalse()
        assertThat(target(builtIn)["kind"].asText()).isEqualTo("CASE")
        assertThat(target(builtIn)["inUse"].asBoolean()).isTrue()
        junk.forEach {
            assertThat(target(it)["kind"].asText()).isEqualTo("NONE")
            assertThat(target(it)["inUse"].asBoolean()).isFalse()
            assertThat(pull(it).status).isEqualTo(409)
            assertThat(restore(it).status).isEqualTo(409)
            assertThat(correct(it, correction()).status).isEqualTo(409)
        }
    }

    @Test
    fun `pulling takes a question out of practice and fixes every open report on it`() {
        val bank = question()
        val other = question()
        val acted = report(copyOf(bank))
        val sibling = report(copyOf(bank), "REVIEWED")
        val dismissed = report(copyOf(bank), "DISMISSED")
        val unrelated = report(copyOf(other))

        val fixedDirectly = call(HttpMethod.PATCH, "/api/admin/reports/$acted", admin, mapOf("status" to "FIXED"))
        assertThat(fixedDirectly.status).isEqualTo(409)
        assertThat(fixedDirectly.body["message"].asText()).isEqualTo("Pull or correct the question instead")

        val reply = pull(acted, "Wrong key")

        assertThat(reply.status).isEqualTo(200)
        assertThat(reply.body["status"].asText()).isEqualTo("FIXED")
        assertThat(reply.body["reviewNotes"].asText()).isEqualTo("Wrong key")
        assertThat(reply.body["target"]["pulled"].asBoolean()).isTrue()
        assertThat(reply.body["target"]["inUse"].asBoolean()).isFalse()
        assertThat(servable(bank)).containsExactly(other.id)
        assertThat(reportRow(sibling)["status"]).isEqualTo("FIXED")
        assertThat(reportRow(sibling)["review_notes"]).isNull()
        assertThat(reportRow(sibling)["reviewed_at"]).isNotNull()
        assertThat(reportRow(dismissed)["status"]).isEqualTo("DISMISSED")
        assertThat(reportRow(unrelated)["status"]).isEqualTo("PENDING")
        assertThat(events("ADMIN_QUESTION_PULLED").last()["questionId"].asText()).isEqualTo(bank.id.toString())
        assertThat(pull(acted).status).isEqualTo(409)
        assertThat(
            call(HttpMethod.PATCH, "/api/admin/reports/$acted", admin, mapOf("status" to "FIXED")).status
        ).isEqualTo(200)

        val restored = restore(acted)

        assertThat(restored.status).isEqualTo(200)
        assertThat(restored.body["status"].asText()).isEqualTo("REVIEWED")
        assertThat(restored.body["matchingReports"].asLong()).isEqualTo(1)
        assertThat(restored.body["target"]["inUse"].asBoolean()).isTrue()
        assertThat(servable(bank)).contains(bank.id)
        assertThat(reportRow(sibling)["status"]).isEqualTo("REVIEWED")
        assertThat(reportRow(dismissed)["status"]).isEqualTo("DISMISSED")
        assertThat(events("ADMIN_QUESTION_RESTORED")).isNotEmpty
        assertThat(restore(acted).status).isEqualTo(409)
    }

    @Test
    fun `a pulled question is not answer-checked`() {
        val waiting = question(answerCheck = "unchecked")
        assertThat(questions.findAwaitingAnswerCheck(3, 10).map { it.id }).containsExactly(waiting.id)

        pull(report(copyOf(waiting)))

        assertThat(questions.findAwaitingAnswerCheck(3, 10)).isEmpty()
    }

    @Test
    fun `resuming an exam replaces a pulled question, and an answer in flight is still graded`() {
        ExamSimulationService.TOPIC_DISTRIBUTION.keys.forEach { topic ->
            listOf("easy", "medium", "hard").forEach { difficulty ->
                repeat(3) {
                    questions.save(question(topic = topic).copy(difficulty = difficulty, id = UUID.randomUUID(),
                        contentHash = UUID.randomUUID().toString()))
                }
            }
        }
        val session = exams.startExam(studentId)
        @Suppress("UNCHECKED_CAST")
        fun current() = (exams.getExamState(studentId, session.id)["nextQuestion"] as Map<String, Any>)["questionId"] as String
        val first = current()
        val reportId = report(mapOf("id" to first, "stem" to "s"))

        assertThat(pull(reportId).status).isEqualTo(200)
        val second = current()

        assertThat(second).isNotEqualTo(first)
        assertThat(current()).isEqualTo(second)
        assertThat(
            jdbc.queryForObject("SELECT current_question_id::text FROM exam_sessions WHERE id = ?", String::class.java, session.id)
        ).isEqualTo(second)

        pull(report(mapOf("id" to second, "stem" to "s")))
        val answer = call(
            HttpMethod.POST, "/api/exam/${session.id}/answer", student,
            mapOf("questionId" to second, "selectedAnswers" to listOf("a"), "timeSpentSeconds" to 5)
        )
        assertThat(answer.status).describedAs(answer.body.toString()).isEqualTo(200)
        assertThat(answer.body["correct"].asBoolean()).isTrue()
    }

    private fun total(query: String) =
        call(HttpMethod.GET, "/api/flags?size=1$query", student).body["totalElements"].asInt()

    @Test
    fun `the review queue leaves out pulled questions and its totals follow`() {
        val pulled = question()
        val kept = question()
        fun flag(questionId: UUID?, category: String = "WRONG", topic: String = "Pharmacology") = jdbc.update(
            "INSERT INTO flagged_questions (user_id, topic, question, category, question_id) VALUES (?, ?, '{}', ?, ?)",
            studentId, topic, category, questionId
        )
        flag(pulled.id)
        flag(kept.id)
        flag(null, "HARD")
        flag(null, "FLASHCARD")
        val reportId = report(copyOf(pulled))
        assertThat(total("")).isEqualTo(4)
        pull(reportId)

        assertThat(total("")).isEqualTo(3)
        assertThat(total("&category=WRONG")).isEqualTo(1)
        assertThat(total("&topic=Pharmacology")).isEqualTo(3)
        restore(reportId)
        assertThat(total("")).isEqualTo(4)
    }

    @Test
    fun `a pulled case study is no longer offered`() {
        val template = caseLibrary.cases.first()
        // The scenario is the text as the student saw it, which a later release may have reworded.
        val data = mapOf(
            "id" to template.questions.first().id, "stem" to "p",
            "scenario" to "Old wording", "caseTitle" to template.title
        )
        val closedEarlier = report(data, "FIXED")
        jdbc.update("UPDATE question_reports SET reviewed_at = now() - interval '1 day' WHERE id = ?", closedEarlier)
        val acted = report(data)
        val sibling = report(data + ("id" to template.questions.last().id))
        val otherCase = report(data + ("caseTitle" to caseLibrary.cases.last().title))
        fun offered() = caseStudies.getAvailableTemplates().map { it.id }
        fun generate() = call(HttpMethod.POST, "/api/ngn/generate", student, mapOf("topic" to template.topic))

        assertThat(correct(acted, correction()).status).isEqualTo(409)
        assertThat(generate().body["id"].asText()).isEqualTo(template.id)

        val reply = pull(acted)

        assertThat(reply.body["target"]["kind"].asText()).isEqualTo("CASE")
        assertThat(reply.body["target"]["pulled"].asBoolean()).isTrue()
        assertThat(offered()).isNotEmpty.doesNotContain(template.id)
        assertThat(generate().status).isEqualTo(502)
        assertThat(reportRow(sibling)["status"]).isEqualTo("FIXED")
        assertThat(reportRow(otherCase)["status"]).isEqualTo("PENDING")
        assertThat(events("ADMIN_QUESTION_PULLED").last()["caseId"].asText()).isEqualTo(template.id)
        assertThat(pull(acted).status).isEqualTo(409)

        assertThat(restore(acted).status).isEqualTo(200)
        assertThat(offered()).contains(template.id)
        assertThat(reportRow(sibling)["status"]).isEqualTo("REVIEWED")
        assertThat(reportRow(closedEarlier)["status"]).isEqualTo("FIXED")
        assertThat(restore(acted).status).isEqualTo(409)
    }

    private fun flashcard(rationale: String) = jdbc.update(
        """INSERT INTO flagged_questions (user_id, topic, question, category, rationale_hash)
           VALUES (?, 't', '{}', 'FLASHCARD', ?)""",
        studentId, hashRationale(rationale)
    )

    private fun queued() = call(HttpMethod.GET, "/api/flags?category=FLASHCARD", student).body["totalElements"].asInt()

    @Test
    fun `pulling leaves flashcards from the rationale out of the queue until restored`() {
        val bank = question()
        flashcard("  Because\n")
        flashcard("Something else")
        val reportId = report(copyOf(bank))

        pull(reportId)

        assertThat(queued()).isEqualTo(1)
        assertThat(total("")).isEqualTo(1)
        assertThat(total("&topic=t")).isEqualTo(1)
        assertThat(jdbc.queryForObject("SELECT count(*) FROM flagged_questions", Int::class.java)).isEqualTo(2)
        restore(reportId)
        assertThat(queued()).isEqualTo(2)
    }

    @Test
    fun `pulling a case leaves out flashcards from its rationales`() {
        val template = caseLibrary.cases.first()
        flashcard(template.questions.last().rationale)
        val reportId = report(mapOf("id" to template.questions.first().id, "stem" to "p", "caseTitle" to template.title))

        pull(reportId)
        assertThat(queued()).isZero()
        restore(reportId)
        assertThat(queued()).isEqualTo(1)
    }

    @Test
    fun `a correction withdraws the old rationale and reinstates the new one`() {
        val bank = question()
        flashcard("Because")
        flashcard("Corrected rationale")
        jdbc.update("INSERT INTO withdrawn_rationales VALUES (?)", hashRationale("Corrected rationale"))

        assertThat(correct(report(copyOf(bank)), correction()).status).isEqualTo(200)

        assertThat(jdbc.queryForList("SELECT rationale_hash FROM withdrawn_rationales", String::class.java))
            .containsExactly(hashRationale("Because"))
        assertThat(queued()).isEqualTo(1)
    }

    @Test
    fun `a correction keeping the rationale of a pulled question brings its flashcards back`() {
        val bank = question()
        flashcard("Because")
        val reportId = report(copyOf(bank))
        pull(reportId)

        assertThat(correct(reportId, correction() + ("rationale" to "Because")).status).isEqualTo(200)

        assertThat(queued()).isEqualTo(1)
    }

    @Test
    fun `a correction made from an out of date copy is refused`() {
        val bank = question()
        val reportId = report(copyOf(bank))
        fun correctedAt() = listed("FIXED").getValue(reportId.toString())["target"]["question"]["correctedAt"].asText()

        assertThat(correct(reportId, correction()).status).isEqualTo(200)
        val first = correctedAt()
        val stale = correct(reportId, correction())

        assertThat(stale.status).isEqualTo(409)
        assertThat(stale.body["message"].asText())
            .isEqualTo("This question was corrected while you had it open. Close this and open it again.")
        assertThat(correct(reportId, correction() + ("correctedAt" to first)).status).isEqualTo(200)
        assertThat(correctedAt()).isNotEqualTo(first)
        assertThat(correct(reportId, correction() + ("correctedAt" to first)).status).isEqualTo(409)
    }

    @Test
    fun `restoring leaves reports closed before the pull alone`() {
        val bank = question()
        val closedEarlier = report(copyOf(bank), "FIXED")
        jdbc.update("UPDATE question_reports SET reviewed_at = now() - interval '1 day' WHERE id = ?", closedEarlier)
        val acted = report(copyOf(bank))

        pull(acted)
        assertThat(
            jdbc.queryForObject(
                "SELECT q.pulled_at = r.reviewed_at FROM generated_questions q, question_reports r WHERE q.id = ? AND r.id = ?",
                Boolean::class.java, bank.id, acted
            )
        ).isTrue()
        restore(acted)

        assertThat(reportRow(acted)["status"]).isEqualTo("REVIEWED")
        assertThat(reportRow(closedEarlier)["status"]).isEqualTo("FIXED")
    }

    @Test
    fun `an unchecked question cannot be marked fixed, a failed one can`() {
        fun fixed(answerCheck: String) = call(
            HttpMethod.PATCH, "/api/admin/reports/${report(copyOf(question(answerCheck = answerCheck)))}", admin,
            mapOf("status" to "FIXED")
        ).status

        assertThat(fixed("unchecked")).isEqualTo(409)
        assertThat(fixed("failed")).isEqualTo(200)
    }

    @Test
    fun `a report with a very long question id is accepted`() {
        // Random, so that compression can't bring it under a btree's limit.
        val id = (1..300).joinToString("") { UUID.randomUUID().toString() }

        assertThat(reportRow(report(mapOf("id" to id, "stem" to "s")))["status"]).isEqualTo("PENDING")
    }

    @Test
    fun `a zero tolerance is refused, and a blank or stored zero one reads as null`() {
        val calculation = mapOf("formula" to "f", "correctAnswer" to 2.0, "unit" to "mL", "tolerance" to 0.0)
        val reportId = report(copyOf(question(type = "dosage", calculation = calculation)))
        fun body(tolerance: Double?) = mapOf(
            "stem" to "Dose", "options" to emptyList<Any>(), "rationale" to "r",
            "calculation" to calculation + ("tolerance" to tolerance)
        )
        fun tolerance() = listed().values.plus(listed("FIXED").values).single()["target"]["question"]["calculation"]["tolerance"]

        assertThat(tolerance().isNull).isTrue()
        listOf(0.0, -1.0).forEach {
            val reply = correct(reportId, body(it))
            assertThat(reply.status).isEqualTo(400)
            assertThat(reply.body["message"].asText()).isEqualTo("tolerance must be above 0, or blank for the default")
        }
        assertThat(correct(reportId, body(null)).status).isEqualTo(200)
        assertThat(tolerance().isNull).isTrue()
    }

    @Test
    fun `exam results flag questions withdrawn or corrected since they were answered`() {
        val pulled = question()
        val corrected = question()
        val untouched = question()
        val correctedBefore = question()
        jdbc.update("UPDATE generated_questions SET pulled_at = now() WHERE id = ?", pulled.id)
        jdbc.update("UPDATE generated_questions SET corrected_at = now() WHERE id = ?", corrected.id)
        jdbc.update("UPDATE generated_questions SET corrected_at = now() - interval '2 days' WHERE id = ?", correctedBefore.id)
        val session = exams.startExam(studentId)
        val answered = Instant.now().minusSeconds(3600).toString()
        val history = listOf(pulled, corrected, untouched, correctedBefore).map {
            mapOf("questionId" to it.id.toString(), "correct" to false, "timestamp" to answered)
        } + mapOf("questionId" to corrected.id.toString(), "correct" to false, "timestamp" to 5)
        jdbc.update(
            "UPDATE exam_sessions SET question_history = ?::jsonb WHERE id = ?",
            json.writeValueAsString(history), session.id
        )

        val review = call(HttpMethod.POST, "/api/exam/${session.id}/finish", student).body["questionReview"]

        assertThat(review.map { it["notice"].asText() }).containsExactly("WITHDRAWN", "CORRECTED", "", "", "")
        assertThat(review[0]["rationale"].asText()).isEmpty()
        assertThat(review[0]["correctAnswer"].isEmpty).isTrue()
        assertThat(review[1]["rationale"].asText()).isEqualTo("Because")
        assertThat(review[1]["correctAnswer"]["correctOptionIds"][0].asText()).isEqualTo("a")
    }

    @Test
    fun `an update to a flag loaded before a correction does not undo it`() {
        val bank = question()
        val flag = flags.save(
            FlaggedQuestion(
                userId = studentId, topic = "t", question = mapOf("stem" to "old"),
                category = FlagCategory.WRONG, questionId = bank.id
            )
        )
        val outer = TransactionTemplate(transactions)
        val separate = TransactionTemplate(transactions).apply {
            propagationBehavior = TransactionDefinition.PROPAGATION_REQUIRES_NEW
        }

        outer.executeWithoutResult {
            val loaded = flags.findById(flag.id).get()
            separate.executeWithoutResult { flags.updateCopies(bank.id, """{"stem": "corrected"}""") }
            loaded.notes = "mine"
            flags.save(loaded)
        }

        val saved = flags.findById(flag.id).get()
        assertThat(saved.notes).isEqualTo("mine")
        assertThat(saved.question["stem"]).isEqualTo("corrected")
    }

    @Test
    fun `a correction changes what is served and students' copies, and leaves usage alone`() {
        val bank = question()
        jdbc.update("UPDATE generated_questions SET usage_count = 7, pulled_at = now() WHERE id = ?", bank.id)
        jdbc.update(
            """INSERT INTO flagged_questions (user_id, topic, question, category, question_id)
               VALUES (?, 't', '{"stem": "old", "difficulty": "medium"}', 'WRONG', ?)""",
            studentId, bank.id
        )
        val acted = report(copyOf(bank))
        val sibling = report(copyOf(bank))

        val reply = correct(acted, correction())

        assertThat(reply.status).describedAs(reply.body.toString()).isEqualTo(200)
        assertThat(reply.body["status"].asText()).isEqualTo("FIXED")
        assertThat(reply.body["target"]["inUse"].asBoolean()).isTrue()
        assertThat(reply.body["target"]["changedSinceReport"].asBoolean()).isTrue()
        val served = questions.findUnattemptedForUser(listOf("Pharmacology"), "mc", "medium", studentId, 10, emptyArray(), null, null).single()
        assertThat(served.stem).isEqualTo("Corrected stem")
        assertThat(served.rationale).isEqualTo("Corrected rationale")
        assertThat(served.options.map { it["text"] }).containsExactly("New a", "New b")
        assertThat(served.correctAnswer).isEqualTo(mapOf("correctOptionIds" to listOf("b")))
        assertThat(served.usageCount).isEqualTo(7)
        assertThat(served.contentHash).isEqualTo(bank.contentHash)
        val copy = json.readTree(
            jdbc.queryForObject("SELECT question::text FROM flagged_questions WHERE question_id = ?", String::class.java, bank.id)
        )
        assertThat(copy["stem"].asText()).isEqualTo("Corrected stem")
        assertThat(copy["options"][1]["isCorrect"].asBoolean()).isTrue()
        assertThat(copy["difficulty"].asText()).isEqualTo("medium")
        assertThat(reportRow(sibling)["status"]).isEqualTo("FIXED")
        val event = events("ADMIN_QUESTION_CORRECTED").last()
        assertThat(event["reportId"].asText()).isEqualTo(acted.toString())
        assertThat(event["before"]["stem"].asText()).isEqualTo(bank.stem)
    }

    @Test
    fun `a dosage correction replaces the calculation`() {
        val calculation = mapOf("formula" to "f", "correctAnswer" to 2.0, "unit" to "mL", "tolerance" to 0.0)
        val bank = question(type = "dosage", answerCheck = "failed", calculation = calculation)
        val acted = report(copyOf(bank) + ("calculation" to calculation))
        assertThat(listed()[acted.toString()]!!["target"]["changedSinceReport"].asBoolean()).isFalse()
        val body = mapOf(
            "stem" to "Dose", "options" to emptyList<Any>(), "rationale" to "r",
            "calculation" to mapOf("formula" to "g", "correctAnswer" to 4, "unit" to "mg", "tolerance" to 0.5)
        )

        assertThat(correct(acted, body + ("calculation" to null)).status).isEqualTo(400)
        val reply = correct(acted, body)

        assertThat(reply.status).describedAs(reply.body.toString()).isEqualTo(200)
        assertThat(reply.body["target"]["inUse"].asBoolean()).isTrue()
        assertThat(reply.body["target"]["question"]["calculation"]["correctAnswer"].asDouble()).isEqualTo(4.0)
        assertThat(events("ADMIN_QUESTION_CORRECTED").last()["before"]["calculation"]["unit"].asText()).isEqualTo("mL")
    }

    @Test
    fun `an invalid correction changes nothing`() {
        val bank = question()
        val acted = report(copyOf(bank))
        val good = correction()
        val a = mapOf("id" to "a", "text" to "A", "isCorrect" to true)
        val b = mapOf("id" to "b", "text" to "B", "isCorrect" to false)
        val calculation = mapOf("formula" to "f", "correctAnswer" to 1, "unit" to "mL", "tolerance" to 0)

        val bad = listOf(
            emptyMap(),
            good + ("stem" to " "),
            good + ("stem" to "x".repeat(10_001)),
            good - "rationale",
            good - "options",
            good + ("options" to listOf(a)),
            good + ("options" to listOf(a, b, null)),
            good + ("options" to listOf(a, a)),
            good + ("options" to listOf(a, b + ("id" to "c"))),
            good + ("options" to listOf(a, b + ("text" to ""))),
            good + ("options" to listOf(a, b - "text")),
            good + ("options" to listOf(a, b - "isCorrect")),
            good + ("options" to listOf(a, b + ("isCorrect" to true))),
            good + ("calculation" to calculation),
            good + ("reviewNotes" to "x".repeat(1001))
        )

        bad.forEach { assertThat(correct(acted, it).status).describedAs(it.toString()).isEqualTo(400) }
        assertThat(questions.findById(bank.id).get().stem).isEqualTo(bank.stem)
        assertThat(reportRow(acted)["status"]).isEqualTo("PENDING")
    }

    @Test
    fun `unknown reports are 404 and students are refused`() {
        val missing = UUID.randomUUID()
        assertThat(pull(missing).status).isEqualTo(404)
        assertThat(restore(missing).status).isEqualTo(404)
        assertThat(correct(missing, correction()).status).isEqualTo(404)
        assertThat(call(HttpMethod.POST, "/api/admin/reports/$missing/pull", student).status).isEqualTo(403)
    }

    @Test
    fun `a permanent delete leaves an audit row, and only for a real deletion`() {
        val (email, _) = register()
        val target = userId(email)
        val adminId = jdbc.queryForObject("SELECT id FROM users WHERE role = 'ADMIN' ORDER BY created_at DESC LIMIT 1", UUID::class.java)!!
        fun delete(id: UUID) = call(HttpMethod.DELETE, "/api/admin/users/$id?confirm=true", admin).status
        val before = events("ADMIN_HARD_DELETE").size

        assertThat(delete(adminId)).isEqualTo(400)
        assertThat(delete(UUID.randomUUID())).isEqualTo(404)
        assertThat(events("ADMIN_HARD_DELETE")).hasSize(before)
        assertThat(delete(target)).isEqualTo(200)

        assertThat(events("ADMIN_HARD_DELETE").last()["targetUserId"].asText()).isEqualTo(target.toString())
        assertThat(
            jdbc.queryForObject(
                "SELECT count(*) FROM audit_log WHERE event_type = 'ADMIN_HARD_DELETE' AND actor_id = ? AND user_id IS NULL",
                Int::class.java, adminId
            )
        ).isEqualTo(1)
    }

    @Test
    fun `logging out is recorded, with or without a live access token`() {
        val (email, cookies) = register()
        fun logouts() = jdbc.queryForObject(
            "SELECT count(*) FROM audit_log WHERE event_type = 'USER_LOGOUT' AND user_id = ?", Int::class.java, userId(email)
        )

        call(HttpMethod.POST, "/api/auth/logout", cookies.filter { it.name == "nclex_refresh" }.toTypedArray())
        assertThat(logouts()).isEqualTo(1)
        call(HttpMethod.POST, "/api/auth/logout", cookies.filter { it.name == "nclex_token" }.toTypedArray())
        assertThat(logouts()).isEqualTo(2)
    }

    @Test
    fun `KPIs count today's answers and Claude calls`() {
        fun kpis() = call(HttpMethod.GET, "/api/admin/kpis", admin).body
        val before = kpis()
        val bank = question()
        fun attempt(source: String, at: String) = jdbc.update(
            "INSERT INTO question_attempts (id, user_id, question_id, correct, credit, source, attempted_at) VALUES (?, ?, ?, true, 1, ?, $at)",
            UUID.randomUUID(), studentId, bank.id, source
        )
        attempt("practice", "now()")
        attempt("exam", "now()")
        attempt("practice", "now() - interval '2 days'")
        listOf("now()", "now() - interval '2 days'").forEach {
            jdbc.update(
                """INSERT INTO ngn_results (user_id, case_id, question_id, topic, score, max_score, answered_at)
                   VALUES (?, ?, 'q', 'Sepsis', 1, 1, $it)""",
                studentId, UUID.randomUUID().toString()
            )
        }
        jdbc.update("INSERT INTO audit_log (event_type) VALUES ('CLAUDE_CALL'), ('CLAUDE_CALL'), ('CLAUDE_CHAT')")

        val after = kpis()

        assertThat(after["questionsAnsweredToday"].asLong() - before["questionsAnsweredToday"].asLong()).isEqualTo(3)
        assertThat(after["claudeApiCallsToday"].asLong() - before["claudeApiCallsToday"].asLong()).isEqualTo(3)
    }
}
