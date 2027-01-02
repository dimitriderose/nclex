package com.nclex.repository

import com.nclex.audit.AuditLogger
import com.nclex.flags.FlaggedQuestionsController
import com.nclex.flags.SetQuestionFlagRequest
import com.nclex.flags.UpdateFlagReviewRequest
import com.nclex.model.FlagCategory
import com.nclex.model.FlaggedQuestion
import com.nclex.model.GeneratedQuestion
import io.mockk.every
import io.mockk.mockk
import jakarta.servlet.http.HttpServletRequest
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.annotation.Propagation
import org.springframework.transaction.annotation.Transactional
import org.springframework.transaction.support.TransactionTemplate
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.util.UUID
import java.util.concurrent.CountDownLatch
import kotlin.concurrent.thread

@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Testcontainers
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class QuestionFlagPersistenceTest {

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
            registry.add("spring.flyway.enabled") { "true" }
            registry.add("spring.jpa.hibernate.ddl-auto") { "validate" }
        }
    }

    @Autowired
    private lateinit var repository: FlaggedQuestionRepository

    @Autowired
    private lateinit var questions: GeneratedQuestionRepository

    @Autowired
    private lateinit var jdbc: JdbcTemplate

    @Autowired
    private lateinit var transactionManager: PlatformTransactionManager

    private val userId = UUID.randomUUID()
    private lateinit var questionId: UUID

    @BeforeEach
    fun seed() {
        jdbc.update("INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'hash')", userId, "$userId@example.com")
        questionId = questions.save(
            GeneratedQuestion(
                topic = "Pharm",
                questionType = "mc",
                difficulty = "easy",
                stem = "Stem",
                rationale = "Why",
                contentHash = UUID.randomUUID().toString()
            )
        ).id
    }

    @AfterEach
    fun cleanup() {
        jdbc.update("DELETE FROM users") // flags cascade
        jdbc.update("DELETE FROM generated_questions")
    }

    private fun flag(category: FlagCategory, question: UUID? = questionId) = repository.save(
        FlaggedQuestion(userId = userId, topic = "Pharm", category = category, questionId = question)
    )

    @Test
    fun `one student flag per question, beside any number of other flags`() {
        flag(FlagCategory.GUESSED)

        assertThatThrownBy { flag(FlagCategory.CONFUSED) }.isInstanceOf(DataIntegrityViolationException::class.java)
        assertThatThrownBy { flag(FlagCategory.REVIEW) }.isInstanceOf(DataIntegrityViolationException::class.java)

        flag(FlagCategory.WRONG)
        flag(FlagCategory.REVIEW, question = null)
        flag(FlagCategory.REVIEW, question = null)
        assertThat(repository.findByUserId(userId)).hasSize(4)
    }

    @Test
    fun `changing the reason replaces the row and leaves the WRONG flag alone`() {
        val controller = FlaggedQuestionsController(repository, questions, mockk<AuditLogger>(relaxed = true))
        val request = mockk<HttpServletRequest> { every { getAttribute("userId") } returns userId }
        // Stands in for the @Transactional proxy.
        val transaction = TransactionTemplate(transactionManager)
        fun set(category: String) = transaction.execute {
            controller.setQuestionFlag(questionId, SetQuestionFlagRequest(category), "UTC", request)
        }!!.body!!
        val wrong = flag(FlagCategory.WRONG)

        val first = set("GUESSED")
        val second = set("CONFUSED")

        assertThat(second.id).isNotEqualTo(first.id)
        assertThat(repository.findByUserId(userId).map { it.id }).containsExactlyInAnyOrder(wrong.id, second.id)

        transaction.execute { controller.deleteQuestionFlag(questionId, request) }
        assertThat(repository.findByUserId(userId).map { it.id }).containsExactly(wrong.id)
    }

    @Test
    fun `an older grade sent while its change is being saved does not overwrite it`() {
        val controller = FlaggedQuestionsController(repository, questions, mockk<AuditLogger>(relaxed = true))
        val request = mockk<HttpServletRequest> { every { getAttribute("userId") } returns userId }
        val transaction = TransactionTemplate(transactionManager)
        val id = flag(FlagCategory.WRONG).id
        fun review(repetitions: Int, at: String) {
            controller.updateFlagReview(id, UpdateFlagReviewRequest(2.5, repetitions, 1, null, at), request)
        }

        val saved = CountDownLatch(1)
        val change = thread {
            transaction.execute {
                review(0, "2026-03-01T10:01:00Z")
                saved.countDown()
                Thread.sleep(500) // The older one arrives before this commits.
            }
        }
        saved.await()
        transaction.execute { review(2, "2026-03-01T10:00:00Z") }
        change.join()

        assertThat(repository.findById(id).get().repetitionCount).isZero()
    }
}
