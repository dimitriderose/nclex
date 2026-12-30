package com.nclex.repository

import com.nclex.model.GeneratedQuestion
import com.nclex.model.QuestionAttempt
import com.nclex.model.UserStats
import com.nclex.stats.StudentAnswersLoader
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.orm.jpa.TestEntityManager
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest
import org.springframework.dao.DataIntegrityViolationException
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
class QuestionAttemptRepositoryTest {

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
    private lateinit var questionAttemptRepository: QuestionAttemptRepository

    @Autowired
    private lateinit var ngnResultRepository: NgnResultRepository

    private lateinit var userId: UUID
    private lateinit var questionId: UUID

    @BeforeEach
    fun seedUserAndQuestion() {
        userId = UUID.randomUUID()
        entityManager.entityManager.createNativeQuery(
            "INSERT INTO users (id, email, password_hash) VALUES (:id, :email, 'hash')"
        ).setParameter("id", userId).setParameter("email", "${userId}@example.com").executeUpdate()

        val question = GeneratedQuestion(
            topic = "Pharmacology",
            questionType = "mc",
            difficulty = "medium",
            stem = "Stem ${UUID.randomUUID()}",
            options = listOf(mapOf("id" to "A", "text" to "Option A", "isCorrect" to true)),
            correctAnswer = mapOf("correctOptionIds" to listOf("A")),
            rationale = "Because A",
            contentHash = "hash-${UUID.randomUUID()}",
            createdAt = Instant.now()
        )
        val merged = entityManager.entityManager.merge(question)
        entityManager.entityManager.flush()
        questionId = merged.id
    }

    @AfterEach
    fun cleanup() {
        // @DataJpaTest already rolls back the per-test transaction, so this is
        // belt-and-suspenders cleanup. Tests that intentionally trigger a
        // DB-level constraint violation leave the Postgres transaction in an
        // aborted state ("current transaction is aborted, commands ignored
        // until end of transaction block"), where any further statement -
        // including these deletes - would throw and fail the test. Skip
        // cleanup in that case; the rollback will discard everything anyway.
        if (isTransactionAborted()) return

        entityManager.entityManager.createNativeQuery("DELETE FROM question_attempts").executeUpdate()
        entityManager.entityManager.createNativeQuery("DELETE FROM generated_questions").executeUpdate()
        entityManager.entityManager.createNativeQuery("DELETE FROM users").executeUpdate()
    }

    private fun isTransactionAborted(): Boolean =
        try {
            entityManager.entityManager.createNativeQuery("SELECT 1").singleResult
            false
        } catch (e: Exception) {
            entityManager.entityManager.clear()
            true
        }

    private fun saveAttempt(correct: Boolean, source: String = "practice"): QuestionAttempt {
        val merged = entityManager.entityManager.merge(
            QuestionAttempt(userId = userId, questionId = questionId, correct = correct, source = source)
        )
        entityManager.entityManager.flush()
        return merged
    }

    // ── findByUserIdAndQuestionId ────────────────────────────────────

    @Test
    fun `returns multiple rows when the same user retried the same question`() {
        val first = saveAttempt(correct = false)
        val second = saveAttempt(correct = true)

        val result = questionAttemptRepository.findByUserIdAndQuestionId(userId, questionId)

        assertThat(result).hasSize(2)
        assertThat(result.map { it.id }).containsExactlyInAnyOrder(first.id, second.id)
        assertThat(result.map { it.correct }).containsExactlyInAnyOrder(false, true)
    }

    @Test
    fun `returns empty list when the user has not attempted this question`() {
        val otherUser = UUID.randomUUID()
        entityManager.entityManager.createNativeQuery(
            "INSERT INTO users (id, email, password_hash) VALUES (:id, :email, 'hash')"
        ).setParameter("id", otherUser).setParameter("email", "${otherUser}@example.com").executeUpdate()
        saveAttempt(correct = true)

        val result = questionAttemptRepository.findByUserIdAndQuestionId(otherUser, questionId)

        assertThat(result).isEmpty()
    }

    // ── findFirstByUserIdAndQuestionIdAndAttemptedAt ─────────────────

    @Test
    fun `finds an attempt by its stored time, to the microsecond`() {
        val attemptedAt = Instant.parse("2026-12-20T12:00:00.123456Z")
        val saved = entityManager.entityManager.merge(
            QuestionAttempt(userId = userId, questionId = questionId, correct = true, attemptedAt = attemptedAt)
        )
        entityManager.entityManager.flush()
        entityManager.entityManager.clear()

        fun find(user: UUID, question: UUID, at: Instant) =
            questionAttemptRepository.findFirstByUserIdAndQuestionIdAndAttemptedAt(user, question, at)

        assertThat(find(userId, questionId, attemptedAt)?.id).isEqualTo(saved.id)
        assertThat(find(userId, questionId, attemptedAt.plusNanos(1000))).isNull()
        assertThat(find(UUID.randomUUID(), questionId, attemptedAt)).isNull()
        assertThat(find(userId, UUID.randomUUID(), attemptedAt)).isNull()
    }

    // ── findRecentWithQuestion ───────────────────────────────────────

    @Test
    fun `joins recent attempts to their question, newest first and up to the limit`() {
        val start = Instant.parse("2026-12-20T12:00:00Z")
        listOf("practice", "practice", "exam").forEachIndexed { day, source ->
            entityManager.entityManager.merge(
                QuestionAttempt(
                    userId = userId,
                    questionId = questionId,
                    correct = source == "exam",
                    source = source,
                    attemptedAt = start.plusSeconds(day * 86_400L)
                )
            )
        }
        entityManager.entityManager.flush()

        val result = questionAttemptRepository.findRecentWithQuestion(userId, PageRequest.of(0, 2))

        assertThat(result.map { it.source }).containsExactly("exam", "practice")
        val newest = result.first()
        assertThat(newest.topic).isEqualTo("Pharmacology")
        assertThat(newest.stem).startsWith("Stem ")
        assertThat(newest.ncjmmStep).isNull()
        assertThat(newest.questionType).isEqualTo("mc")
        assertThat(newest.correct).isTrue()
        assertThat(newest.attemptedAt).isEqualTo(start.plusSeconds(2 * 86_400L))
        assertThat(questionAttemptRepository.findRecentWithQuestion(UUID.randomUUID(), PageRequest.of(0, 2))).isEmpty()
    }

    @Test
    fun `later practice does not push exam answers out of what a student has answered`() {
        saveAttempt(correct = true, source = "exam")
        repeat(1000) {
            entityManager.entityManager.merge(
                QuestionAttempt(
                    userId = userId, questionId = questionId, correct = false, source = "practice",
                    attemptedAt = Instant.now().plusSeconds(60L + it)
                )
            )
        }
        entityManager.entityManager.flush()

        val answers = StudentAnswersLoader(questionAttemptRepository, ngnResultRepository).load(UserStats(userId = userId))

        assertThat(answers.all.map { it.credit }).containsExactly(1.0)
        assertThat(answers.all.map { it.questionType }).containsExactly("mc")
        assertThat(answers.attempts).hasSize(1000).allMatch { it.source == "practice" }
    }

    // ── FK constraints ───────────────────────────────────────────────

    @Test
    fun `persisting an attempt with a bogus question_id violates the foreign key constraint`() {
        val attempt = QuestionAttempt(userId = userId, questionId = UUID.randomUUID(), correct = true)

        assertThatPersistFails(attempt)
    }

    @Test
    fun `persisting an attempt with a bogus user_id violates the foreign key constraint`() {
        val attempt = QuestionAttempt(userId = UUID.randomUUID(), questionId = questionId, correct = true)

        assertThatPersistFails(attempt)
    }

    private fun assertThatPersistFails(attempt: QuestionAttempt) {
        var threw = false
        try {
            entityManager.entityManager.merge(attempt)
            entityManager.entityManager.flush()
        } catch (e: Exception) {
            threw = true
            assertThat(e).isInstanceOfAny(DataIntegrityViolationException::class.java, RuntimeException::class.java)
            // Postgres aborts the surrounding transaction once a statement
            // fails at the DB level. Clear the persistence context so any
            // later interaction within this test (or @AfterEach cleanup,
            // which detects and skips on an aborted transaction) doesn't
            // trip over stale managed entities.
            entityManager.entityManager.clear()
        }
        assertThat(threw).isTrue
    }
}
