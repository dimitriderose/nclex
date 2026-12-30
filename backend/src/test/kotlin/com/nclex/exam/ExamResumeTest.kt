package com.nclex.exam

import com.nclex.exception.ConflictException
import com.nclex.model.ExamSession
import com.nclex.model.ExamStatus
import com.nclex.model.GeneratedQuestion
import com.nclex.repository.ExamSessionRepository
import com.nclex.repository.GeneratedQuestionRepository
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.get
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.TimeUnit

/** An exam keeps its question until it is answered, however many requests ask for it. */
@SpringBootTest(properties = ["nclex.account-deletion.cron=-", "nclex.snapshot.cron=-", "nclex.answer-check.batch-size=0"])
@AutoConfigureMockMvc
@Testcontainers
class ExamResumeTest {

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
    @Autowired private lateinit var service: ExamSimulationService
    @Autowired private lateinit var sessions: ExamSessionRepository
    @Autowired private lateinit var questions: GeneratedQuestionRepository
    @Autowired private lateinit var mockMvc: MockMvc

    /** Enough in every topic and difficulty that the bank never has to generate one. */
    @BeforeEach
    fun fillBank() {
        if (questions.count() > 0) return
        for (topic in ExamSimulationService.TOPIC_DISTRIBUTION.keys) {
            for (difficulty in listOf("easy", "medium", "hard")) {
                repeat(5) { n ->
                    questions.save(
                        GeneratedQuestion(
                            topic = topic,
                            questionType = "mc",
                            difficulty = difficulty,
                            stem = "$topic $difficulty $n",
                            options = listOf(mapOf("id" to "a", "text" to "A"), mapOf("id" to "b", "text" to "B")),
                            correctAnswer = mapOf("correctOptionIds" to listOf("a")),
                            rationale = "Because",
                            contentHash = "$topic-$difficulty-$n",
                            answerCheck = GeneratedQuestion.ANSWER_CHECK_PASSED
                        )
                    )
                }
            }
        }
    }

    private fun newStudent(): UUID {
        val userId = UUID.randomUUID()
        jdbc.update("INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'hash')", userId, "$userId@example.com")
        return userId
    }

    @Suppress("UNCHECKED_CAST")
    private fun questionOf(userId: UUID, sessionId: UUID) =
        (service.getExamState(userId, sessionId)["nextQuestion"] as Map<String, Any>)["questionId"] as String

    private fun stored(sessionId: UUID): ExamSession = sessions.findById(sessionId).orElseThrow()

    @Test
    fun `asking again gives the same question`() {
        val userId = newStudent()
        val session = service.startExam(userId)

        val first = questionOf(userId, session.id)

        repeat(5) { assertThat(questionOf(userId, session.id)).isEqualTo(first) }
        assertThat(stored(session.id).currentQuestionId.toString()).isEqualTo(first)
    }

    @Test
    fun `a deleted current question is replaced`() {
        val userId = newStudent()
        val session = service.startExam(userId)
        val first = questionOf(userId, session.id)

        jdbc.update("DELETE FROM generated_questions WHERE id = ?::uuid", first)
        assertThat(stored(session.id).currentQuestionId).isNull()

        assertThat(questionOf(userId, session.id)).isNotEqualTo(first)
    }

    @Test
    fun `an answer submitted twice at once is counted once`() {
        val userId = newStudent()
        val session = service.startExam(userId)
        val request = AnswerRequest(questionOf(userId, session.id), listOf("a"), 5)

        val start = CyclicBarrier(2)
        val attempts = List(2) {
            CompletableFuture.supplyAsync {
                start.await(10, TimeUnit.SECONDS)
                runCatching { service.submitAnswer(userId, session.id, request) }
            }
        }.map { it.get(20, TimeUnit.SECONDS) }

        assertThat(attempts.count { it.isSuccess }).isEqualTo(1)
        assertThat(attempts.single { it.isFailure }.exceptionOrNull()).isInstanceOf(ConflictException::class.java)
        assertThat(stored(session.id).questionHistory).hasSize(1)
        assertThat(stored(session.id).totalQuestions).isEqualTo(1)
        assertThat(
            jdbc.queryForObject("SELECT COUNT(*) FROM question_attempts WHERE user_id = ?", Int::class.java, userId)
        ).isEqualTo(1)
    }

    @Test
    fun `two resumes at once are given one question`() {
        val userId = newStudent()
        repeat(5) {
            val session = service.startExam(userId)
            // Both read the exam before either has recorded a question.
            val copies = List(2) { stored(session.id) }
            val start = CyclicBarrier(2)

            val ids = copies.map { copy ->
                CompletableFuture.supplyAsync {
                    start.await(10, TimeUnit.SECONDS)
                    service.getNextQuestion(copy)["questionId"] as String
                }
            }.map { it.get(20, TimeUnit.SECONDS) }

            assertThat(ids.toSet()).containsExactly(stored(session.id).currentQuestionId.toString())
        }
    }

    @Test
    fun `a question chosen before the exam moved on is not recorded`() {
        val userId = newStudent()
        val session = service.startExam(userId)
        val before = stored(session.id)
        service.submitAnswer(userId, session.id, AnswerRequest(questionOf(userId, session.id), listOf("a"), 5))

        val late = runCatching { service.getNextQuestion(before) }

        assertThat(late.exceptionOrNull()).isInstanceOf(ConflictException::class.java)
        assertThat(stored(session.id).currentQuestionId).isNull()
    }

    @Test
    fun `two exams left in progress do not stop a new one`() {
        val userId = newStudent()
        val old = List(2) { sessions.save(ExamSession(userId = userId)) }

        val started = service.startExam(userId)
        service.endOtherExams(userId, started.id)

        assertThat(old.map { stored(it.id).status }).containsOnly(ExamStatus.ABANDONED)
        assertThat(stored(started.id).status).isEqualTo(ExamStatus.IN_PROGRESS)
    }

    @Test
    fun `starting over an expired exam keeps its result`() {
        val userId = newStudent()
        val startedAt = Instant.now().minus(2, ChronoUnit.DAYS).truncatedTo(ChronoUnit.MILLIS)
        val old = sessions.save(
            ExamSession(userId = userId, totalQuestions = 1, correctCount = 1, startedAt = startedAt)
        )

        val started = service.startExam(userId)
        service.endOtherExams(userId, started.id)

        val ended = stored(old.id)
        assertThat(ended.status).isEqualTo(ExamStatus.TIMED_OUT)
        assertThat(ended.elapsedSeconds).isEqualTo(ended.timeLimitMinutes * 60L)
        assertThat(ended.completedAt).isEqualTo(startedAt.plusSeconds(ended.timeLimitMinutes * 60L))
        assertThat(ended.passPrediction).isNull()
        assertThat(stored(started.id).status).isEqualTo(ExamStatus.IN_PROGRESS)
    }

    @Test
    fun `an exam that has a question is not discarded`() {
        val userId = newStudent()
        val session = service.startExam(userId)
        questionOf(userId, session.id)

        assertThat(service.discardExam(userId, session.id)).isFalse()

        assertThat(sessions.existsById(session.id)).isTrue()
    }

    @Test
    fun `two starts finishing one after the other leave one exam`() {
        val userId = newStudent()
        val first = service.startExam(userId)
        val second = service.startExam(userId)

        service.endOtherExams(userId, second.id)
        service.endOtherExams(userId, first.id)

        assertThat(stored(second.id).status).isEqualTo(ExamStatus.IN_PROGRESS)
        assertThat(stored(first.id).status).isEqualTo(ExamStatus.ABANDONED)
    }

    @Test
    fun `current is its own route and reports the newest exam`() {
        val userId = newStudent()
        val login = authentication(UsernamePasswordAuthenticationToken(userId, null, emptyList()))

        mockMvc.get("/api/exam/current") { with(login) }.andExpect {
            status { isOk() }
            content { json("""{"exam":null}""", true) }
        }

        val session = service.startExam(userId)
        mockMvc.get("/api/exam/current") { with(login) }.andExpect {
            status { isOk() }
            jsonPath("$.exam.sessionId") { value(session.id.toString()) }
            jsonPath("$.exam.expired") { value(false) }
        }
        assertThat(stored(session.id).currentQuestionId).isNull()
    }
}
