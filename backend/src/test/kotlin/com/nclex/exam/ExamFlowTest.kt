package com.nclex.exam

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.exception.ExternalServiceException
import com.nclex.model.ExamSession
import com.nclex.model.ExamStatus
import com.nclex.model.GeneratedQuestion
import com.nclex.question.QuestionGenerationService
import com.nclex.repository.ExamSessionRepository
import com.nclex.repository.GeneratedQuestionRepository
import io.mockk.every
import io.mockk.mockk
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.context.TestConfiguration
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Primary
import org.springframework.http.MediaType
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.ResultActionsDsl
import org.springframework.test.web.servlet.get
import org.springframework.test.web.servlet.post
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.util.UUID

/** The exam over HTTP, with a bank that runs short and generation that always fails. */
@SpringBootTest(properties = ["nclex.account-deletion.cron=-", "nclex.snapshot.cron=-", "nclex.answer-check.batch-size=0"])
@AutoConfigureMockMvc
@Testcontainers
class ExamFlowTest {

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

    @TestConfiguration
    class FailingGeneration {
        @Bean
        @Primary
        fun failingGenerationService(): QuestionGenerationService = mockk {
            every {
                generateQuestion(any(), any(), any(), any(), any(), any(), any())
            } throws ExternalServiceException("down")
        }
    }

    @Autowired private lateinit var jdbc: JdbcTemplate
    @Autowired private lateinit var sessions: ExamSessionRepository
    @Autowired private lateinit var questions: GeneratedQuestionRepository
    @Autowired private lateinit var mockMvc: MockMvc

    private val userId = UUID.randomUUID()

    @BeforeEach
    fun setUp() {
        jdbc.update("DELETE FROM question_attempts")
        jdbc.update("DELETE FROM generated_questions")
        jdbc.update("INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'hash')", userId, "$userId@example.com")
    }

    /** One question, whose right answer is "a". */
    private fun bankQuestion(
        difficulty: String = "medium",
        topic: String = "Management of Care"
    ): GeneratedQuestion = questions.save(
        GeneratedQuestion(
            topic = topic,
            questionType = "mc",
            difficulty = difficulty,
            stem = "Stem ${UUID.randomUUID()}",
            options = listOf(mapOf("id" to "a", "text" to "A"), mapOf("id" to "b", "text" to "B")),
            correctAnswer = mapOf("correctOptionIds" to listOf("a")),
            rationale = "Because",
            contentHash = UUID.randomUUID().toString(),
            answerCheck = GeneratedQuestion.ANSWER_CHECK_PASSED
        )
    )

    private val login get() = authentication(UsernamePasswordAuthenticationToken(userId, null, emptyList()))

    private fun post(path: String, json: String? = null) = mockMvc.post(path) {
        with(login)
        with(csrf())
        requestAttr("userId", userId)
        if (json != null) {
            contentType = MediaType.APPLICATION_JSON
            content = json
        }
    }

    private fun get(path: String) = mockMvc.get(path) { with(login) }

    private fun ResultActionsDsl.body(status: Int = 200): JsonNode {
        val response = andReturn().response
        assertThat(response.status).describedAs(response.contentAsString).isEqualTo(status)
        return ObjectMapper().readTree(response.contentAsString)
    }

    private fun answer(sessionId: String, questionId: String, option: String) =
        post("/api/exam/$sessionId/answer", """{"questionId":"$questionId","selectedAnswers":["$option"]}""")

    private fun start(): Pair<String, String> {
        val body = post("/api/exam/start").body()
        return body["sessionId"].asText() to body["currentQuestion"]["questionId"].asText()
    }

    private fun count(table: String): Int =
        jdbc.queryForObject("SELECT COUNT(*) FROM $table WHERE user_id = ?", Int::class.java, userId)!!

    private fun JsonNode.assertScoreOnly() {
        // Sent as null for pages opened before the update.
        for (field in listOf("passPrediction", "confidenceLevel")) {
            assertThat(has(field)).describedAs(field).isTrue()
            assertThat(get(field).isNull).describedAs(field).isTrue()
        }
        for (field in listOf("minQuestions", "difficultyAnalysis")) {
            assertThat(has(field)).describedAs(field).isFalse()
        }
        assertThat(has("correctCount")).isTrue()
        assertThat(has("totalQuestions")).isTrue()
    }

    @Test
    fun `a question of another difficulty is served, and a saved answer survives there being no next one`() {
        val only = bankQuestion(difficulty = "easy")
        val (sessionId, questionId) = start()
        assertThat(questionId).isEqualTo(only.id.toString())

        val body = answer(sessionId, questionId, "b").body()

        assertThat(body["correct"].asBoolean()).isFalse()
        assertThat(body["examContinues"].asBoolean()).isTrue()
        assertThat(body.has("nextQuestion")).isTrue()
        assertThat(body["nextQuestion"].isNull).isTrue()
        assertThat(count("question_attempts")).isEqualTo(1)
        // Review would show the miss before the exam is over.
        assertThat(count("flagged_questions")).isZero()

        val state = get("/api/exam/$sessionId").body()
        assertThat(state["status"].asText()).isEqualTo("IN_PROGRESS")
        assertThat(state["expired"].asBoolean()).isFalse()
        assertThat(state.has("nextQuestion")).isTrue()
        assertThat(state["nextQuestion"].isNull).isTrue()
    }

    private fun statusOf(sessionId: String) = sessions.findById(UUID.fromString(sessionId)).orElseThrow().status

    @Test
    fun `a start that cannot get a question keeps the old exam`() {
        bankQuestion()
        val (sessionId, questionId) = start()
        answer(sessionId, questionId, "a").body()

        post("/api/exam/start").body(502)

        assertThat(statusOf(sessionId)).isEqualTo(ExamStatus.IN_PROGRESS)
        assertThat(count("exam_sessions")).isEqualTo(1)
    }

    @Test
    fun `a start with a question ends the old exam, keeping the result of a timed-out one`() {
        repeat(2) { bankQuestion() }
        val (first, _) = start()
        val (second, questionId) = start()
        assertThat(statusOf(first)).isEqualTo(ExamStatus.ABANDONED)

        answer(second, questionId, "a").body()
        jdbc.update("UPDATE exam_sessions SET started_at = started_at - INTERVAL '2 days' WHERE id = ?::uuid", second)
        val (third, _) = start()

        assertThat(statusOf(second)).isEqualTo(ExamStatus.TIMED_OUT)
        assertThat(statusOf(third)).isEqualTo(ExamStatus.IN_PROGRESS)
    }

    @Test
    fun `an exam still opens with no question, and can be ended`() {
        val only = bankQuestion()
        val (sessionId, questionId) = start()
        jdbc.update("UPDATE exam_sessions SET current_question_id = NULL WHERE id = ?::uuid", sessionId)
        post("/api/questions/$questionId/attempt", """{"correct":true}""").body(201)
        assertThat(questionId).isEqualTo(only.id.toString())

        assertThat(get("/api/exam/$sessionId").body()["nextQuestion"].isNull).isTrue()
        post("/api/exam/$sessionId/finish").body()

        assertThat(statusOf(sessionId)).isEqualTo(ExamStatus.COMPLETED)
    }

    @Test
    fun `a stand-in question is labelled, stored and resumed with its own difficulty`() {
        val easy = bankQuestion(difficulty = "easy")

        val body = post("/api/exam/start").body()
        val sessionId = body["sessionId"].asText()
        val question = body["currentQuestion"]
        assertThat(question["questionId"].asText()).isEqualTo(easy.id.toString())
        assertThat(question["difficulty"].asDouble()).isEqualTo(0.2)
        assertThat(question["difficultyLabel"].asText()).isEqualTo("Easy")
        assertThat(get("/api/exam/$sessionId").body()["nextQuestion"]).isEqualTo(question)

        val answered = answer(sessionId, easy.id.toString(), "a").body()

        // The level steps from where the exam was, not from the question served.
        assertThat(answered["currentDifficulty"].asDouble()).isEqualTo(0.55)
        val stored = sessions.findById(UUID.fromString(sessionId)).orElseThrow()
        assertThat(stored.questionHistory.single()["difficulty"]).isEqualTo(0.2)
    }

    @Test
    fun `a question stored under the practice topic name counts as the exam's topic`() {
        bankQuestion(topic = "Pharmacological Therapies")

        val body = post("/api/exam/start").body()
        val question = body["currentQuestion"]
        assertThat(question["topic"].asText()).isEqualTo("Pharmacological and Parenteral Therapies")
        answer(body["sessionId"].asText(), question["questionId"].asText(), "a").body()

        val stored = sessions.findById(UUID.fromString(body["sessionId"].asText())).orElseThrow()
        assertThat(stored.topicBreakdown.keys).containsExactly("Pharmacological and Parenteral Therapies")
    }

    private fun practise(vararg shown: UUID) = post(
        "/api/questions/generate",
        """{"topic":"Management of Care","excludeIds":[${shown.joinToString(",") { "\"$it\"" }}]}"""
    )

    @Test
    fun `practice repeats a skipped question rather than failing, but not the one just shown`() {
        val skipped = bankQuestion()
        val justShown = bankQuestion()

        val repeated = practise(skipped.id, justShown.id).body()

        assertThat(repeated["id"].asText()).isEqualTo(skipped.id.toString())
        assertThat(questions.findById(skipped.id).orElseThrow().usageCount).isEqualTo(1)

        post("/api/questions/${skipped.id}/attempt", """{"correct":true}""").body(201)
        practise(skipped.id, justShown.id).body(502)
    }

    @Test
    fun `a question missed in practice and in the exam is flagged once`() {
        bankQuestion()
        val (sessionId, questionId) = start()
        post("/api/questions/$questionId/attempt", """{"correct":false}""").body(201)

        answer(sessionId, questionId, "b").body()
        post("/api/exam/$sessionId/finish").body()

        assertThat(count("flagged_questions")).isEqualTo(1)
    }

    @Test
    fun `part marks add up through the exam and never show while it runs`() {
        repeat(4) {
            questions.save(
                bankQuestion().copy(
                    id = UUID.randomUUID(),
                    questionType = "sata",
                    stem = "Pick ${UUID.randomUUID()}",
                    contentHash = UUID.randomUUID().toString(),
                    options = listOf("a", "b", "c", "d").map { mapOf("id" to it, "text" to it) },
                    correctAnswer = mapOf("correctOptionIds" to listOf("a", "b", "c"))
                )
            )
        }
        jdbc.update("DELETE FROM generated_questions WHERE question_type = 'mc'")
        var (sessionId, questionId) = start()

        repeat(3) {
            val response = answer(sessionId, questionId, "a").body()
            assertThat(response["correct"].asBoolean()).isFalse()
            assertThat(response.has("credit")).isFalse()
            assertThat(response.has("correctCount")).isFalse()
            val state = get("/api/exam/$sessionId").body()
            assertThat(state["correctCount"].asInt()).isZero()
            assertThat(state.has("topicBreakdown")).isFalse()
            assertThat(state.has("questionReview")).isFalse()
            questionId = state["nextQuestion"]["questionId"].asText()
        }
        val results = post("/api/exam/$sessionId/finish").body()

        // Three thirds are one whole mark.
        assertThat(results["correctCount"].toString()).isEqualTo("1")
        assertThat(results["topicBreakdown"]["Management of Care"]["correct"].toString()).isEqualTo("1")
        assertThat(results["questionReview"].map { it["credit"].asDouble() }).containsExactly(1.0 / 3, 1.0 / 3, 1.0 / 3)
        assertThat(jdbc.queryForList("SELECT credit FROM question_attempts", Double::class.java))
            .containsExactly(1.0 / 3, 1.0 / 3, 1.0 / 3)
        assertThat(count("flagged_questions")).isEqualTo(3)
        assertThat(
            jdbc.queryForObject("SELECT correct_count FROM exam_sessions WHERE user_id = ?", Double::class.java, userId)
        ).isEqualTo(1.0)
        assertThat(get("/api/exam/history").body()[0]["correctCount"].toString()).isEqualTo("1")
    }

    @Test
    fun `misses reach review when the exam ends, whether finished or replaced`() {
        repeat(3) { bankQuestion() }
        val (first, missed) = start()
        answer(first, missed, "b").body()
        assertThat(count("flagged_questions")).isZero()

        val (second, alsoMissed) = start()
        assertThat(statusOf(first)).isEqualTo(ExamStatus.ABANDONED)
        assertThat(count("flagged_questions")).isEqualTo(1)

        answer(second, alsoMissed, "b").body()
        post("/api/exam/$second/finish").body()

        assertThat(
            jdbc.queryForList(
                "SELECT question_id::text FROM flagged_questions WHERE user_id = ? AND category = 'WRONG'",
                String::class.java, userId
            )
        ).containsExactlyInAnyOrder(missed, alsoMissed)
    }

    @Test
    fun `an answer to an unknown question is refused and counts for nothing`() {
        bankQuestion()
        val (sessionId, _) = start()
        jdbc.update("UPDATE exam_sessions SET current_question_id = NULL WHERE id = ?::uuid", sessionId)

        answer(sessionId, UUID.randomUUID().toString(), "a").body(409)

        assertThat(sessions.findById(UUID.fromString(sessionId)).orElseThrow().totalQuestions).isZero()
        assertThat(count("question_attempts")).isZero()
    }

    @Test
    fun `a start with an empty bank leaves no exam behind`() {
        post("/api/exam/start").body(502)

        assertThat(count("exam_sessions")).isZero()
    }

    private fun startWith(json: String?) = post("/api/exam/start", json)

    @Test
    fun `a length from 85 to 150 is saved and reported`() {
        bankQuestion()
        for (count in listOf(85, 150)) {
            val body = startWith("""{"questionCount":$count}""").body()
            val sessionId = body["sessionId"].asText()

            assertThat(body["questionCount"].asInt()).isEqualTo(count)
            assertThat(body["currentQuestion"]["minQuestions"].asInt()).isEqualTo(count)
            assertThat(body["currentQuestion"]["maxQuestions"].asInt()).isEqualTo(count)
            assertThat(sessions.findById(UUID.fromString(sessionId)).orElseThrow().questionCount).isEqualTo(count)
            assertThat(get("/api/exam/$sessionId").body()["questionCount"].asInt()).isEqualTo(count)
            assertThat(get("/api/exam/current").body()["exam"]["questionCount"].asInt()).isEqualTo(count)
        }
    }

    @Test
    fun `no body or a null length gives an adaptive exam`() {
        bankQuestion()
        for (json in listOf(null, "{}", """{"questionCount":null}""")) {
            val body = startWith(json).body()

            assertThat(body["questionCount"].isNull).describedAs("$json").isTrue()
            assertThat(body["currentQuestion"]["maxQuestions"].asInt()).isEqualTo(150)
        }
    }

    @Test
    fun `a length outside the range is refused and starts nothing`() {
        bankQuestion()
        for (count in listOf(84, 151)) {
            val body = startWith("""{"questionCount":$count}""").body(400)

            assertThat(body["message"].asText()).isEqualTo("questionCount: must be between 85 and 150")
        }
        assertThat(count("exam_sessions")).isZero()
    }

    @Test
    fun `an answer list that is empty, too long or has a bad entry is refused`() {
        bankQuestion()
        val (sessionId, questionId) = start()
        val many = List(27) { "\"a\"" }.joinToString(",")
        val long = "a".repeat(101)

        for (answers in listOf("[]", "[$many]", "[\"\"]", "[\" \"]", "[null]", "[\"$long\"]", "null")) {
            post("/api/exam/$sessionId/answer", """{"questionId":"$questionId","selectedAnswers":$answers}""")
                .body(400)
        }
        post("/api/exam/$sessionId/answer", """{"questionId":"$questionId","selectedAnswer":"a"}""").body(400)

        assertThat(count("question_attempts")).isZero()
    }

    @Test
    fun `a dosage question stands in, is graded from the typed number and reviewed with its calculation`() {
        val question = questions.save(
            GeneratedQuestion(
                topic = "Pharmacological and Parenteral Therapies",
                questionType = "dosage",
                difficulty = "medium",
                ncjmmStep = "take_action",
                stem = "How many mL?",
                correctAnswer = mapOf(
                    "correctOptionIds" to emptyList<String>(),
                    "calculation" to mapOf("formula" to "d / c", "correctAnswer" to 2.5, "unit" to "mL", "tolerance" to 0)
                ),
                rationale = "Because",
                contentHash = UUID.randomUUID().toString(),
                answerCheck = GeneratedQuestion.ANSWER_CHECK_PASSED
            )
        )
        val body = startWith(null).body()
        val sessionId = body["sessionId"].asText()
        assertThat(body["currentQuestion"]["type"].asText()).isEqualTo("DOSAGE")
        assertThat(body["currentQuestion"]["unit"].asText()).isEqualTo("mL")
        assertThat(body.toString()).doesNotContain("d / c", "tolerance", "correctAnswer")

        assertThat(answer(sessionId, question.id.toString(), "2.6").body()["correct"].asBoolean()).isTrue()
        val results = post("/api/exam/$sessionId/finish").body()

        val review = results["questionReview"][0]
        assertThat(review["type"].asText()).isEqualTo("DOSAGE")
        assertThat(review["selectedAnswers"].map { it.asText() }).containsExactly("2.6")
        assertThat(review["correctAnswer"]["calculation"]["correctAnswer"].asDouble()).isEqualTo(2.5)
        assertThat(results["stepBreakdown"].fieldNames().asSequence().toList())
            .isEqualTo(QuestionGenerationService.NCJMM_STEPS)
        assertThat(results["stepBreakdown"]["take_action"]["total"].asInt()).isEqualTo(1)
    }

    @Test
    fun `responses give the score and no prediction, and none is audited`() {
        bankQuestion()
        val old = sessions.save(
            ExamSession(
                userId = userId, status = ExamStatus.COMPLETED, totalQuestions = 90, correctCount = 60.0
            )
        )
        val (sessionId, questionId) = start()
        answer(sessionId, questionId, "a").body()

        post("/api/exam/$sessionId/finish").body().assertScoreOnly()

        get("/api/exam/$sessionId").body().assertScoreOnly()
        get("/api/exam/${old.id}").body().assertScoreOnly()
        val history = get("/api/exam/history").body()
        assertThat(history).hasSize(2)
        history.forEach { it.assertScoreOnly() }
        val audited = jdbc.queryForList(
            "SELECT metadata::text FROM audit_log WHERE event_type = 'EXAM_COMPLETED' AND user_id = ?",
            String::class.java, userId
        )
        assertThat(audited).isNotEmpty().allSatisfy { assertThat(it).doesNotContain("passPrediction", "confidence") }
    }
}
