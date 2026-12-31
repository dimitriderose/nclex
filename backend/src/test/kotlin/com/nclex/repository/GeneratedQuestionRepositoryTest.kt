package com.nclex.repository

import com.nclex.model.GeneratedQuestion
import com.nclex.model.QuestionAttempt
import com.nclex.question.subtopicKey
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.orm.jpa.TestEntityManager
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest
import org.springframework.data.domain.PageRequest
import org.springframework.data.domain.Pageable
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID

@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Testcontainers
class GeneratedQuestionRepositoryTest {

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
    private lateinit var generatedQuestionRepository: GeneratedQuestionRepository

    @Autowired
    private lateinit var questionAttemptRepository: QuestionAttemptRepository

    private val userA = UUID.randomUUID()
    private val userB = UUID.randomUUID()

    @BeforeEach
    fun seedUsers() {
        entityManager.entityManager.createNativeQuery(
            "INSERT INTO users (id, email, password_hash) VALUES (:id, :email, 'hash')"
        ).setParameter("id", userA).setParameter("email", "${userA}@example.com").executeUpdate()

        entityManager.entityManager.createNativeQuery(
            "INSERT INTO users (id, email, password_hash) VALUES (:id, :email, 'hash')"
        ).setParameter("id", userB).setParameter("email", "${userB}@example.com").executeUpdate()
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
        entityManager.entityManager.createNativeQuery("DELETE FROM flagged_questions").executeUpdate()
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

    private fun question(
        topic: String = "Pharmacology",
        questionType: String = "mc",
        difficulty: String = "medium",
        usageCount: Int = 0,
        contentHash: String = UUID.randomUUID().toString(),
        answerCheck: String = "passed",
        answerCheckAttempts: Int = 0,
        createdAt: Instant = Instant.now()
    ): GeneratedQuestion {
        val q = GeneratedQuestion(
            topic = topic,
            questionType = questionType,
            difficulty = difficulty,
            ncjmmStep = "recognize_cues",
            stem = "Stem $contentHash",
            options = listOf(mapOf("id" to "A", "text" to "Option A", "isCorrect" to true)),
            correctAnswer = mapOf("correctOptionIds" to listOf("A")),
            rationale = "Because A",
            source = "OpenStax",
            contentHash = contentHash,
            usageCount = usageCount,
            createdAt = createdAt,
            lastUsedAt = null,
            answerCheck = answerCheck,
            answerCheckAttempts = answerCheckAttempts
        )
        val merged = entityManager.entityManager.merge(q)
        entityManager.entityManager.flush()
        return merged
    }

    private fun attempt(userId: UUID, questionId: UUID, correct: Boolean = true): QuestionAttempt {
        val a = QuestionAttempt(userId = userId, questionId = questionId, correct = correct)
        val merged = entityManager.entityManager.merge(a)
        entityManager.entityManager.flush()
        return merged
    }

    // ── findUnattemptedForUser ───────────────────────────────────────

    @Test
    fun `excludes rows the user has attempted but includes rows attempted by others`() {
        val attemptedByUserA = question(usageCount = 1)
        val attemptedByUserB = question(usageCount = 2)
        val untouched = question(usageCount = 0)

        attempt(userA, attemptedByUserA.id)
        attempt(userB, attemptedByUserB.id)
        entityManager.entityManager.flush()

        val result = generatedQuestionRepository.findUnattemptedForUser(listOf("Pharmacology"), "mc", "medium", userA, 10, emptyArray(), null, null)

        val ids = result.map { it.id }
        assertThat(ids).contains(attemptedByUserB.id, untouched.id)
        assertThat(ids).doesNotContain(attemptedByUserA.id)
    }

    @Test
    fun `orders results by usage_count ascending`() {
        val high = question(usageCount = 5)
        val low = question(usageCount = 0)
        val mid = question(usageCount = 2)

        val result = generatedQuestionRepository.findUnattemptedForUser(listOf("Pharmacology"), "mc", "medium", userA, 10, emptyArray(), null, null)

        val ids = result.map { it.id }
        assertThat(ids).containsExactly(low.id, mid.id, high.id)
    }

    @Test
    fun `filters by topic, question type, and difficulty`() {
        val matching = question(topic = "Pharmacology", questionType = "mc", difficulty = "medium")
        question(topic = "Cardiology", questionType = "mc", difficulty = "medium")
        question(topic = "Pharmacology", questionType = "sata", difficulty = "medium")
        question(topic = "Pharmacology", questionType = "mc", difficulty = "hard")

        val result = generatedQuestionRepository.findUnattemptedForUser(listOf("Pharmacology"), "mc", "medium", userA, 10, emptyArray(), null, null)

        assertThat(result).extracting<UUID> { it.id }.containsExactly(matching.id)
    }

    @Test
    fun `a saved hard question is found again by a hard lookup`() {
        val hard = question(difficulty = "hard")

        val result = generatedQuestionRepository.findUnattemptedForUser(listOf("Pharmacology"), "mc", "hard", userA, 10, emptyArray(), null, null)

        assertThat(result).extracting<UUID> { it.id }.containsExactly(hard.id)
    }

    // ── countByDrug ──────────────────────────────────────────────────

    @Test
    fun `countByDrug counts checked and unchecked rows of the asked drugs`() {
        fun row(drug: String?, check: String = "passed", pulledAt: Instant? = null) {
            val saved = question(answerCheck = check)
            entityManager.entityManager.merge(saved.copy(drug = drug, pulledAt = pulledAt))
        }
        row("metformin")
        row("metformin", check = "unchecked")
        row("metformin", check = "failed")
        row("metformin", pulledAt = Instant.now())
        row("sitagliptin")
        row("warfarin")
        row(null)
        entityManager.entityManager.flush()

        val counts = generatedQuestionRepository.countByDrug(listOf("metformin", "sitagliptin", "liraglutide"))

        assertThat(counts.associate { it.drug to it.total }).isEqualTo(mapOf("metformin" to 2L, "sitagliptin" to 1L))
    }

    @Test
    fun `insertIfAbsent saves the drug`() {
        val id = UUID.randomUUID()

        generatedQuestionRepository.insertIfAbsent(
            id, "Pharmacology", "mc", "medium", null, "Stem", "[]", "{}", "Why", null, "drug-$id", null, "metformin"
        )

        assertThat(generatedQuestionRepository.findById(id).get().drug).isEqualTo("metformin")
    }

    // ── insertIfAbsent ───────────────────────────────────────────────

    @Test
    fun `insertIfAbsent returns the new id when content_hash is not a duplicate`() {
        val id = UUID.randomUUID()
        val hash = "fresh-hash-${UUID.randomUUID()}"

        val returnedId = generatedQuestionRepository.insertIfAbsent(
            id = id,
            topic = "Pharmacology",
            questionType = "mc",
            difficulty = "medium",
            ncjmmStep = "recognize_cues",
            stem = "A brand new stem",
            options = """[{"id":"A","text":"Option A","isCorrect":true}]""",
            correctAnswer = """{"correctOptionIds":["A"]}""",
            rationale = "Because A",
            source = "OpenStax",
            contentHash = hash,
            subtopic = "Beta-blockers"
        )

        assertThat(returnedId).isEqualTo(id)
        assertThat(generatedQuestionRepository.findById(id).get().subtopic).isEqualTo("Beta-blockers")
    }

    @Test
    fun `insertIfAbsent returns null on content_hash collision and does not create a duplicate row`() {
        val hash = "shared-hash-${UUID.randomUUID()}"
        val existing = question(contentHash = hash)
        entityManager.entityManager.flush()
        entityManager.entityManager.clear()

        val newId = UUID.randomUUID()
        val returnedId = generatedQuestionRepository.insertIfAbsent(
            id = newId,
            topic = "Pharmacology",
            questionType = "mc",
            difficulty = "medium",
            ncjmmStep = "recognize_cues",
            stem = "A different stem text entirely",
            options = """[{"id":"A","text":"Option A","isCorrect":true}]""",
            correctAnswer = """{"correctOptionIds":["A"]}""",
            rationale = "Because A",
            source = "OpenStax",
            contentHash = hash,
            subtopic = null
        )

        assertThat(returnedId).isNull()
        assertThat(generatedQuestionRepository.findById(newId)).isEmpty
        assertThat(generatedQuestionRepository.findByContentHash(hash)?.id).isEqualTo(existing.id)

        val countWithHash = entityManager.entityManager
            .createNativeQuery("SELECT COUNT(*) FROM generated_questions WHERE content_hash = :hash")
            .setParameter("hash", hash)
            .singleResult as Number
        assertThat(countWithHash.toInt()).isEqualTo(1)
    }

    // ── answer check ─────────────────────────────────────────────────

    private fun reload(id: UUID): GeneratedQuestion {
        entityManager.entityManager.clear()
        return generatedQuestionRepository.findById(id).orElseThrow()
    }

    @Test
    fun `excluded ids are not returned`() {
        val first = question()
        val second = question()
        val third = question()

        fun find(vararg excluded: UUID) = generatedQuestionRepository
            .findUnattemptedForUser(listOf("Pharmacology"), "mc", "medium", userA, 10, arrayOf(*excluded), null, null)
            .map { it.id }

        assertThat(find()).containsExactlyInAnyOrder(first.id, second.id, third.id)
        assertThat(find(second.id)).containsExactlyInAnyOrder(first.id, third.id)
        assertThat(find(first.id, second.id, third.id)).isEmpty()
    }

    @Test
    fun `the fallback takes the preferred topic, then the closest difficulty, then the least used`() {
        val preferredFar = question(topic = "A", difficulty = "hard", usageCount = 0)
        val preferredNear = question(topic = "A2", difficulty = "medium", usageCount = 9)
        val sameRare = question(topic = "B", difficulty = "easy", usageCount = 1)
        val sameCommon = question(topic = "B", difficulty = "easy", usageCount = 5)
        val nextDoor = question(topic = "B", difficulty = "medium", usageCount = 0)
        val farthest = question(topic = "B", difficulty = "hard", usageCount = 0)
        question(topic = "Elsewhere", difficulty = "easy")
        question(topic = "A", questionType = "pharmacology", difficulty = "easy")
        question(topic = "A", difficulty = "easy", answerCheck = "unchecked")
        question(topic = "A", difficulty = "easy", answerCheck = "failed")
        generatedQuestionRepository.saveAndFlush(
            question(topic = "A", difficulty = "easy").copy(pulledAt = Instant.now())
        )

        fun next() = generatedQuestionRepository
            .findFallbackForUser(listOf("A", "A2", "B"), listOf("A", "A2"), "easy", userA)?.id

        for (expected in listOf(preferredNear, preferredFar, sameRare, sameCommon, nextDoor, farthest)) {
            assertThat(next()).isEqualTo(expected.id)
            attempt(userA, expected.id)
        }
        assertThat(next()).isNull()
    }

    @Test
    fun `the fallback serves every type the exam does`() {
        val rows = listOf("mc", "sata", "dosage").map { question(topic = "A", questionType = it, difficulty = "easy") }

        val served = rows.map {
            val id = generatedQuestionRepository.findFallbackForUser(listOf("A"), listOf("A"), "easy", userA)!!.id
            attempt(userA, id)
            id
        }

        assertThat(served).containsExactlyInAnyOrderElementsOf(rows.map { it.id })
    }

    @Test
    fun `only rows that passed the answer check are served`() {
        val passed = question(answerCheck = "passed")
        question(answerCheck = "unchecked")
        question(answerCheck = "failed")

        val result = generatedQuestionRepository.findUnattemptedForUser(listOf("Pharmacology"), "mc", "medium", userA, 10, emptyArray(), null, null)

        assertThat(result).extracting<UUID> { it.id }.containsExactly(passed.id)
    }

    @Test
    fun `insertIfAbsent saves the row as passed`() {
        val id = UUID.randomUUID()
        generatedQuestionRepository.insertIfAbsent(
            id = id, topic = "Pharmacology", questionType = "mc", difficulty = "medium", ncjmmStep = null,
            stem = "Stem", options = "[]", correctAnswer = "{}", rationale = "R", source = null,
            contentHash = UUID.randomUUID().toString(), subtopic = null
        )

        val saved = reload(id)
        assertThat(saved.answerCheck).isEqualTo("passed")
        assertThat(saved.answerCheckedAt).isNotNull
    }

    @Test
    fun `a row saved without check columns is unchecked`() {
        val id = UUID.randomUUID()
        entityManager.entityManager.createNativeQuery(
            """INSERT INTO generated_questions (id, topic, question_type, difficulty, stem, options, correct_answer,
               rationale, content_hash) VALUES (:id, 't', 'mc', 'easy', 's', '[]', '{}', 'r', :hash)"""
        ).setParameter("id", id).setParameter("hash", id.toString()).executeUpdate()

        val saved = reload(id)
        assertThat(saved.answerCheck).isEqualTo("unchecked")
        assertThat(saved.answerCheckAttempts).isZero()
        assertThat(saved.answerCheckReason).isNull()
        assertThat(saved.answerCheckedAt).isNull()
    }

    @Test
    fun `the check queue is fewest attempts first, then oldest`() {
        val start = Instant.now().minus(1, ChronoUnit.DAYS)
        fun unchecked(attempts: Int, age: Long) = question(
            answerCheck = "unchecked", answerCheckAttempts = attempts, createdAt = start.minusSeconds(age)
        )
        val retried = unchecked(attempts = 1, age = 300)
        val newer = unchecked(attempts = 0, age = 100)
        val older = unchecked(attempts = 0, age = 200)
        unchecked(attempts = 5, age = 400)
        question(answerCheck = "passed")
        question(answerCheck = "failed")

        assertThat(generatedQuestionRepository.findAwaitingAnswerCheck(5, 10)).extracting<UUID> { it.id }
            .containsExactly(older.id, newer.id, retried.id)
        assertThat(generatedQuestionRepository.findAwaitingAnswerCheck(5, 1)).extracting<UUID> { it.id }
            .containsExactly(older.id)
    }

    @Test
    fun `check updates change unchecked rows only`() {
        val toPass = question(answerCheck = "unchecked")
        val toFail = question(answerCheck = "unchecked")
        val now = Instant.now()

        assertThat(generatedQuestionRepository.countAnswerCheckAttempt(toPass.id)).isEqualTo(1)
        assertThat(generatedQuestionRepository.markAnswerCheckPassed(toPass.id, now)).isEqualTo(1)
        assertThat(generatedQuestionRepository.markAnswerCheckFailed(toFail.id, "wrong key", now)).isEqualTo(1)

        assertThat(generatedQuestionRepository.markAnswerCheckFailed(toPass.id, "late", now)).isZero()
        assertThat(generatedQuestionRepository.markAnswerCheckPassed(toFail.id, now)).isZero()
        assertThat(generatedQuestionRepository.countAnswerCheckAttempt(toFail.id)).isZero()

        assertThat(reload(toPass.id).answerCheck).isEqualTo("passed")
        assertThat(reload(toPass.id).answerCheckAttempts).isEqualTo(1)
        val failed = reload(toFail.id)
        assertThat(failed.answerCheck).isEqualTo("failed")
        assertThat(failed.answerCheckReason).isEqualTo("wrong key")
        assertThat(failed.answerCheckedAt).isNotNull
    }

    // ── findUnattemptedForUser: focus and several topics ─────────────

    private fun focused(
        stepWanted: String? = null,
        subtopicWanted: String? = null,
        topics: List<String> = listOf("Pharmacology")
    ) = generatedQuestionRepository
        .findUnattemptedForUser(topics, "mc", "medium", userA, 100, emptyArray(), stepWanted, subtopicWanted?.let(::subtopicKey))
        .map { it.id }

    private fun tagged(
        subtopic: String? = null,
        step: String? = "recognize_cues",
        topic: String = "Pharmacology",
        pulledAt: Instant? = null,
        answerCheck: String = "passed"
    ): UUID {
        val row = entityManager.entityManager.merge(
            question(topic = topic, answerCheck = answerCheck)
                .copy(subtopic = subtopic, ncjmmStep = step, pulledAt = pulledAt)
        )
        entityManager.entityManager.flush()
        return row.id
    }

    @Test
    fun `narrows by step and by sub-topic, alone or together`() {
        val both = tagged(subtopic = "Insulin", step = "take_action")
        val stepOnly = tagged(subtopic = "Diuretics", step = "take_action")
        val subtopicOnly = tagged(subtopic = "Insulin", step = "analyze_cues")
        val neither = tagged(subtopic = null, step = null)

        assertThat(focused()).containsExactlyInAnyOrder(both, stepOnly, subtopicOnly, neither)
        assertThat(focused(stepWanted = "take_action")).containsExactlyInAnyOrder(both, stepOnly)
        assertThat(focused(subtopicWanted = "Insulin")).containsExactlyInAnyOrder(both, subtopicOnly)
        assertThat(focused("take_action", "Insulin")).containsExactly(both)
    }

    @Test
    fun `spellings of a sub-topic that share a key are one sub-topic, in SQL as in Kotlin`() {
        val spellings = listOf("Beta-Blockers", "beta blockers", "  BETA -- Blockers. ", "Beta_Blockers")
        val ids = spellings.map { tagged(subtopic = it) }
        tagged(subtopic = "Betablockers")

        assertThat(spellings.map(::subtopicKey).distinct()).containsExactly("beta blockers")
        assertThat(focused(subtopicWanted = "Beta-blockers")).containsExactlyInAnyOrderElementsOf(ids)

        for (name in listOf("C. diff Infections", "Alzheimer's and Parkinson's", "Sjögren syndrome", "Type 2 (T2DM)")) {
            val id = tagged(subtopic = name)
            assertThat(focused(subtopicWanted = name)).containsExactly(id)
        }
    }

    @Test
    fun `takes rows from any of several topics, still leaving out unusable ones`() {
        val first = tagged(subtopic = "Falls", topic = "Safety and Infection Control")
        val second = tagged(subtopic = "Falls", topic = "Basic Care and Comfort")
        tagged(subtopic = "Falls", topic = "Management of Care")
        tagged(subtopic = "Falls", topic = "Basic Care and Comfort", pulledAt = Instant.now())
        tagged(subtopic = "Falls", topic = "Basic Care and Comfort", answerCheck = "unchecked")
        attempt(userA, tagged(subtopic = "Falls", topic = "Basic Care and Comfort"))

        val topics = listOf("Safety and Infection Control", "Basic Care and Comfort")

        assertThat(focused("recognize_cues", "Falls", topics)).containsExactlyInAnyOrder(first, second)
    }

    @Test
    fun `findServableSubtopics leaves out names with no question that can be served`() {
        tagged(subtopic = "Insulin")
        tagged(subtopic = "Pulled", pulledAt = Instant.now())
        tagged(subtopic = "Unchecked", answerCheck = "unchecked")

        assertThat(generatedQuestionRepository.findServableSubtopics(listOf("Pharmacology"), PageRequest.of(0, 10)))
            .containsExactly("Insulin")
    }

    @Test
    fun `findSubtopics can list every name`() {
        tagged(subtopic = "Insulin")
        tagged(subtopic = "Diuretics")

        assertThat(generatedQuestionRepository.findSubtopics(listOf("Pharmacology"), Pageable.unpaged()))
            .containsExactlyInAnyOrder("Insulin", "Diuretics")
    }

    // ── findSubtopics ────────────────────────────────────────────────

    @Test
    fun `findSubtopics lists a topic's sub-topics, most common first and up to the limit`() {
        fun insert(topic: String, subtopic: String?) = generatedQuestionRepository.insertIfAbsent(
            id = UUID.randomUUID(), topic = topic, questionType = "mc", difficulty = "medium", ncjmmStep = null,
            stem = "Stem", options = "[]", correctAnswer = "{}", rationale = "R", source = null,
            contentHash = UUID.randomUUID().toString(), subtopic = subtopic
        )
        listOf("Diuretics", "Insulin", "Insulin", "Opioids", null).forEach { insert("Pharmacology", it) }
        insert("Management of Care", "Delegation")

        assertThat(generatedQuestionRepository.findSubtopics(listOf("Pharmacology"), PageRequest.of(0, 2)))
            .containsExactly("Insulin", "Diuretics")
        assertThat(generatedQuestionRepository.findSubtopics(listOf("Pharmacology", "Management of Care"), PageRequest.of(0, 5)))
            .containsExactly("Insulin", "Delegation", "Diuretics", "Opioids")
    }

    // ── bumpUsage ────────────────────────────────────────────────────

    @Test
    fun `bumpUsage updates usage_count and last_used_at only for the given ids`() {
        val targeted = question(usageCount = 0)
        val untouched = question(usageCount = 0)
        entityManager.entityManager.flush()
        entityManager.entityManager.clear()

        val now = Instant.now().truncatedTo(ChronoUnit.MICROS)
        generatedQuestionRepository.bumpUsage(listOf(targeted.id), now)
        entityManager.entityManager.clear()

        val updated = generatedQuestionRepository.findById(targeted.id).orElseThrow()
        val unchanged = generatedQuestionRepository.findById(untouched.id).orElseThrow()

        assertThat(updated.usageCount).isEqualTo(1)
        assertThat(updated.lastUsedAt).isNotNull
        assertThat(unchanged.usageCount).isEqualTo(0)
        assertThat(unchanged.lastUsedAt).isNull()
    }

    // ── findByContentHash ────────────────────────────────────────────

    @Test
    fun `findByContentHash round-trips a persisted row`() {
        val hash = "roundtrip-hash-${UUID.randomUUID()}"
        val saved = question(contentHash = hash)
        entityManager.entityManager.flush()
        entityManager.entityManager.clear()

        val found = generatedQuestionRepository.findByContentHash(hash)

        assertThat(found).isNotNull
        assertThat(found?.id).isEqualTo(saved.id)
        assertThat(found?.contentHash).isEqualTo(hash)
    }

    @Test
    fun `findByContentHash returns null for an unknown hash`() {
        assertThat(generatedQuestionRepository.findByContentHash("does-not-exist-${UUID.randomUUID()}")).isNull()
    }

    // ── content_hash UNIQUE constraint ───────────────────────────────

    @Test
    fun `content_hash has a unique constraint enforced at the database level`() {
        val hash = "unique-check-${UUID.randomUUID()}"
        question(contentHash = hash)
        entityManager.entityManager.flush()

        val duplicate = GeneratedQuestion(
            topic = "Pharmacology",
            questionType = "mc",
            difficulty = "medium",
            stem = "Another stem",
            options = listOf(mapOf("id" to "A", "text" to "Option A", "isCorrect" to true)),
            correctAnswer = mapOf("correctOptionIds" to listOf("A")),
            rationale = "Because A",
            contentHash = hash
        )

        assertThatThrownByPersisting(duplicate)
    }

    private fun assertThatThrownByPersisting(entity: GeneratedQuestion) {
        var threw = false
        try {
            entityManager.entityManager.merge(entity)
            entityManager.entityManager.flush()
        } catch (e: Exception) {
            threw = true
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
