package com.nclex.repository

import com.nclex.model.GeneratedQuestion
import jakarta.persistence.LockModeType
import org.springframework.data.domain.Pageable
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Lock
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import org.springframework.data.repository.query.Param
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.util.UUID

interface DrugCount {
    val drug: String
    val total: Long
}

interface GeneratedQuestionRepository : JpaRepository<GeneratedQuestion, UUID> {

    fun findByContentHash(contentHash: String): GeneratedQuestion?

    /**
     * Bank-first selection: rows for this topic/type/difficulty the user hasn't attempted yet,
     * least-used first (with random tiebreak) so the pool rotates fairly. Correlated NOT EXISTS
     * scales far better than NOT IN/LEFT JOIN for this anti-join shape.
     * Only rows that passed the answer check are served.
     * [excludeIds] is an array because an empty one works with ALL, unlike an empty IN list.
     * A null [ncjmmStep] or [subtopicKey] matches any row; the key is matched as
     * com.nclex.question.subtopicKey builds it. The casts give Postgres a type for a null.
     */
    @Query(
        value = """
            SELECT gq.* FROM generated_questions gq
            WHERE gq.topic IN (:topics) AND gq.question_type = :questionType AND gq.difficulty = :difficulty
              AND (CAST(:ncjmmStep AS text) IS NULL OR gq.ncjmm_step = CAST(:ncjmmStep AS text))
              AND (CAST(:subtopicKey AS text) IS NULL
                  OR btrim(regexp_replace(lower(gq.subtopic), '[^a-z0-9]+', ' ', 'g')) = CAST(:subtopicKey AS text))
              AND gq.answer_check = 'passed'
              AND gq.pulled_at IS NULL
              AND NOT EXISTS (
                  SELECT 1 FROM question_attempts qa
                  WHERE qa.user_id = :userId AND qa.question_id = gq.id
              )
              AND gq.id <> ALL(:excludeIds)
            ORDER BY gq.usage_count ASC, random()
            LIMIT :limit
        """,
        nativeQuery = true
    )
    fun findUnattemptedForUser(
        @Param("topics") topics: Collection<String>,
        @Param("questionType") questionType: String,
        @Param("difficulty") difficulty: String,
        @Param("userId") userId: UUID,
        @Param("limit") limit: Int,
        @Param("excludeIds") excludeIds: Array<UUID>,
        @Param("ncjmmStep") ncjmmStep: String?,
        @Param("subtopicKey") subtopicKey: String?
    ): List<GeneratedQuestion>

    /**
     * A checked row from [topics], of a type the exam serves, that the user hasn't attempted:
     * [preferredTopics] first, then the difficulty closest to [difficulty], then least used.
     */
    @Query(
        value = """
            SELECT gq.* FROM generated_questions gq
            WHERE gq.topic IN (:topics) AND gq.question_type IN ('mc', 'sata', 'dosage')
              AND gq.answer_check = 'passed'
              AND gq.pulled_at IS NULL
              AND NOT EXISTS (
                  SELECT 1 FROM question_attempts qa
                  WHERE qa.user_id = :userId AND qa.question_id = gq.id
              )
            ORDER BY (gq.topic IN (:preferredTopics)) DESC,
              abs(CASE gq.difficulty WHEN 'easy' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END
                - CASE :difficulty WHEN 'easy' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END),
              gq.usage_count ASC, random()
            LIMIT 1
        """,
        nativeQuery = true
    )
    fun findFallbackForUser(
        @Param("topics") topics: Collection<String>,
        @Param("preferredTopics") preferredTopics: Collection<String>,
        @Param("difficulty") difficulty: String,
        @Param("userId") userId: UUID
    ): GeneratedQuestion?

    /**
     * Native upsert-by-content-hash. Returns the new row's id, or null if a row with this
     * hash already existed (caller falls back to findByContentHash to get the existing id).
     * Avoids app-level "catch the unique violation" handling, which is fragile across
     * Hibernate's exception wrapping.
     *
     * The row is inserted as already passed: only call this with a question that has passed the
     * answer check.
     */
    @Query(
        value = """
            INSERT INTO generated_questions
                (id, topic, subtopic, question_type, difficulty, ncjmm_step, stem, options, correct_answer,
                 rationale, source, content_hash, usage_count, created_at, last_used_at,
                 answer_check, answer_checked_at, drug)
            VALUES
                (:id, :topic, :subtopic, :questionType, :difficulty, :ncjmmStep, :stem,
                 CAST(:options AS jsonb), CAST(:correctAnswer AS jsonb),
                 :rationale, :source, :contentHash, 0, NOW(), NULL,
                 'passed', NOW(), :drug)
            ON CONFLICT (content_hash) DO NOTHING
            RETURNING id
        """,
        nativeQuery = true
    )
    fun insertIfAbsent(
        @Param("id") id: UUID,
        @Param("topic") topic: String,
        @Param("questionType") questionType: String,
        @Param("difficulty") difficulty: String,
        @Param("ncjmmStep") ncjmmStep: String?,
        @Param("stem") stem: String,
        @Param("options") options: String,
        @Param("correctAnswer") correctAnswer: String,
        @Param("rationale") rationale: String,
        @Param("source") source: String?,
        @Param("contentHash") contentHash: String,
        @Param("subtopic") subtopic: String?,
        @Param("drug") drug: String? = null
    ): UUID?

    /** How many usable or still unchecked questions each of [drugs] has. A drug with none is left out. */
    @Query(
        """
        SELECT q.drug AS drug, COUNT(q) AS total FROM GeneratedQuestion q
        WHERE q.drug IN :drugs AND q.answerCheck <> 'failed' AND q.pulledAt IS NULL
        GROUP BY q.drug
        """
    )
    fun countByDrug(drugs: Collection<String>): List<DrugCount>

    /** Sub-topic names already used under any of a category's names, most common first. */
    @Query(
        """
        SELECT q.subtopic FROM GeneratedQuestion q
        WHERE q.topic IN :topics AND q.subtopic IS NOT NULL
        GROUP BY q.subtopic
        ORDER BY COUNT(q) DESC, q.subtopic
        """
    )
    fun findSubtopics(topics: Collection<String>, pageable: Pageable): List<String>

    /** As [findSubtopics], but only names that have a question which can be served. */
    @Query(
        """
        SELECT q.subtopic FROM GeneratedQuestion q
        WHERE q.topic IN :topics AND q.subtopic IS NOT NULL
          AND q.answerCheck = 'passed' AND q.pulledAt IS NULL
        GROUP BY q.subtopic
        ORDER BY COUNT(q) DESC, q.subtopic
        """
    )
    fun findServableSubtopics(topics: Collection<String>, pageable: Pageable): List<String>

    /**
     * Atomic single-statement bump — avoids the read-then-write race that would lose
     * concurrent updates to usage_count under load (DBA finding; see plan's "Reconciled
     * judgment calls"). Async/batched aggregation is the documented follow-up if this
     * becomes a measurable contention point — not built preemptively.
     *
     * Note: native queries require the IN-list parameter to be parenthesized — `IN :ids`
     * is JPQL collection-expansion syntax and is NOT expanded by Hibernate for native SQL;
     * it must be written as `IN (:ids)` for the driver to bind/expand the List<UUID>.
     *
     * Callers are expected to guard against empty id lists and to pre-sort ids for
     * deterministic lock ordering — see [com.nclex.question.QuestionBankPersistence.bumpUsage],
     * which owns that orchestration so this stays a declarative query method.
     */
    @Modifying
    @Query(
        value = "UPDATE generated_questions SET usage_count = usage_count + 1, last_used_at = :now WHERE id IN (:ids)",
        nativeQuery = true
    )
    fun bumpUsage(@Param("ids") ids: List<UUID>, @Param("now") now: Instant)

    /** Rows still waiting for the answer check: fewest attempts first, then oldest. */
    @Query(
        value = """
            SELECT * FROM generated_questions
            WHERE answer_check = 'unchecked' AND answer_check_attempts < :maxAttempts AND pulled_at IS NULL
            ORDER BY answer_check_attempts, created_at
            LIMIT :limit
        """,
        nativeQuery = true
    )
    fun findAwaitingAnswerCheck(
        @Param("maxAttempts") maxAttempts: Int,
        @Param("limit") limit: Int
    ): List<GeneratedQuestion>

    @Transactional
    @Modifying
    @Query(
        value = """
            UPDATE generated_questions SET answer_check = 'passed', answer_checked_at = :now
            WHERE id = :id AND answer_check = 'unchecked'
        """,
        nativeQuery = true
    )
    fun markAnswerCheckPassed(@Param("id") id: UUID, @Param("now") now: Instant): Int

    @Transactional
    @Modifying
    @Query(
        value = """
            UPDATE generated_questions
            SET answer_check = 'failed', answer_check_reason = :reason, answer_checked_at = :now
            WHERE id = :id AND answer_check = 'unchecked'
        """,
        nativeQuery = true
    )
    fun markAnswerCheckFailed(@Param("id") id: UUID, @Param("reason") reason: String, @Param("now") now: Instant): Int

    @Transactional
    @Modifying
    @Query(
        value = """
            UPDATE generated_questions SET answer_check_attempts = answer_check_attempts + 1
            WHERE id = :id AND answer_check = 'unchecked'
        """,
        nativeQuery = true
    )
    fun countAnswerCheckAttempt(@Param("id") id: UUID): Int

    /** Makes admin actions on one question take turns. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT q FROM GeneratedQuestion q WHERE q.id = :id")
    fun findByIdForUpdate(@Param("id") id: UUID): GeneratedQuestion?

    @Modifying(clearAutomatically = true)
    @Query("UPDATE GeneratedQuestion q SET q.pulledAt = :pulledAt WHERE q.id = :id")
    fun setPulledAt(@Param("id") id: UUID, @Param("pulledAt") pulledAt: Instant?): Int

    /**
     * Saves a corrected question and puts it back in use, leaving usage counts alone. content_hash
     * stays that of the original stem, so a regenerated copy of it can't come in as a new row.
     */
    @Modifying(clearAutomatically = true)
    @Query(
        value = """
            UPDATE generated_questions
            SET stem = :stem, options = CAST(:options AS jsonb), correct_answer = CAST(:correctAnswer AS jsonb),
                rationale = :rationale, pulled_at = NULL, corrected_at = :now,
                answer_check = 'passed', answer_check_reason = NULL, answer_checked_at = :now
            WHERE id = :id
        """,
        nativeQuery = true
    )
    fun applyCorrection(
        @Param("id") id: UUID,
        @Param("stem") stem: String,
        @Param("options") options: String,
        @Param("correctAnswer") correctAnswer: String,
        @Param("rationale") rationale: String,
        @Param("now") now: Instant
    ): Int
}
