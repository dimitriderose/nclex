package com.nclex.repository

import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.audit.AuditLogger
import com.nclex.config.RateLimitService
import com.nclex.exception.NotFoundException
import com.nclex.flags.FlaggedQuestionsController
import com.nclex.flashcard.CreateFlashcardRequest
import com.nclex.flashcard.FlashcardContent
import com.nclex.flashcard.FlashcardGenerator
import com.nclex.flashcard.FlashcardService
import com.nclex.model.FlagCategory
import com.nclex.model.FlaggedQuestion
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
import java.time.ZoneOffset
import java.util.UUID

// No test-wide transaction: the service relies on each repository call committing on its
// own, which is what makes the unique-index race observable here.
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Testcontainers
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class FlashcardPersistenceTest {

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
    private lateinit var jdbc: JdbcTemplate

    @Autowired
    private lateinit var transactionManager: PlatformTransactionManager

    private val userA = UUID.randomUUID()
    private val userB = UUID.randomUUID()

    @BeforeEach
    fun seedUsers() {
        listOf(userA, userB).forEach {
            jdbc.update("INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'hash')", it, "$it@example.com")
        }
    }

    @AfterEach
    fun cleanup() {
        jdbc.update("DELETE FROM users") // flags cascade
    }

    private fun card(userId: UUID, hash: String? = "h".repeat(64), category: FlagCategory = FlagCategory.FLASHCARD) =
        repository.save(
            FlaggedQuestion(
                userId = userId,
                topic = "Pharm",
                question = mapOf("front" to "Q", "back" to "A"),
                category = category,
                rationaleHash = hash
            )
        )

    @Test
    fun `migration allows flashcards and keeps the hash out of the JSON`() {
        val saved = card(userA)

        val found = repository.findByUserIdAndCategoryAndRationaleHash(userA, FlagCategory.FLASHCARD, "h".repeat(64))!!

        assertThat(found.id).isEqualTo(saved.id)
        assertThat(found.question).containsEntry("front", "Q")
        val json = ObjectMapper().findAndRegisterModules().writeValueAsString(found)
        assertThat(json).contains("\"category\":\"FLASHCARD\"").doesNotContain("rationaleHash", "hhhh")
    }

    @Test
    fun `category check still rejects unknown values`() {
        assertThatThrownBy {
            jdbc.update(
                "INSERT INTO flagged_questions (user_id, topic, question, category) VALUES (?, 't', '{}', 'NOPE')",
                userA
            )
        }.isInstanceOf(DataIntegrityViolationException::class.java)
    }

    @Test
    fun `one flashcard per student per rationale`() {
        card(userA)

        assertThatThrownBy { card(userA) }.isInstanceOf(DataIntegrityViolationException::class.java)

        card(userB)
        card(userA, category = FlagCategory.REVIEW) // index covers flashcards only
        assertThat(repository.findByUserId(userA)).hasSize(2)
    }

    @Test
    fun `service returns the other request's card when it loses the race`() {
        val rateLimitService: RateLimitService = mockk()
        val generator: FlashcardGenerator = mockk()
        val service = FlashcardService(repository, rateLimitService, generator)
        val request = CreateFlashcardRequest(topic = "Pharm", rationale = "Protamine reverses heparin.")
        every { rateLimitService.tryConsumeFlashcard(any()) } returns true

        // While the first request waits on Claude, a second one makes the same card.
        lateinit var winner: FlaggedQuestion
        var calls = 0
        every { generator.generate(any(), any()) } answers {
            if (calls++ == 0) winner = service.createCard(userA, request, ZoneOffset.UTC).card
            FlashcardContent("Q", "A")
        }

        val result = service.createCard(userA, request, ZoneOffset.UTC)

        assertThat(result.created).isFalse()
        assertThat(result.card.id).isEqualTo(winner.id)
        assertThat(repository.findByUserId(userA)).hasSize(1)
    }

    @Test
    fun `DELETE removes only the owner's card`() {
        val auditLogger: AuditLogger = mockk(relaxed = true)
        val controller = FlaggedQuestionsController(repository, mockk(), auditLogger)
        // Stands in for the @Transactional proxy around deleteFlag.
        val transaction = TransactionTemplate(transactionManager)
        fun requestFrom(userId: UUID) = mockk<HttpServletRequest> {
            every { getAttribute("userId") } returns userId
        }
        val saved = card(userA)

        assertThatThrownBy { transaction.execute { controller.deleteFlag(saved.id, requestFrom(userB)) } }
            .isInstanceOf(NotFoundException::class.java)
        assertThat(repository.findById(saved.id)).isPresent

        val response = transaction.execute { controller.deleteFlag(saved.id, requestFrom(userA)) }!!

        assertThat(response.statusCode.value()).isEqualTo(200)
        assertThat(repository.findById(saved.id)).isEmpty
    }
}
