package com.nclex.admin

import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.content.ContentCatalogue
import com.nclex.model.FlagCategory
import com.nclex.ngn.NGNCaseStudyService
import com.nclex.question.QuestionGenerationService
import com.nclex.stats.ReadinessScoreService
import com.nclex.studyplan.DrugClassMatcher
import org.springframework.boot.context.properties.bind.Bindable
import org.springframework.boot.context.properties.bind.Binder
import org.springframework.beans.factory.annotation.Value
import org.springframework.core.env.Environment
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.sql.ResultSet
import java.time.Instant
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit

/** [withinDays] is how far back the cohort goes: the audit log holds nothing older. */
data class RetentionDto(val cohort: Long, val returned: Long, val withinDays: Long)
data class StreaksDto(val none: Long, val days1to3: Long, val days4to7: Long, val over7: Long)
data class TypeCountDto(val type: String, val count: Long)
data class BandCountDto(val band: String, val count: Long)
data class AccuracyDto(val name: String, val correct: Double, val total: Long)
data class HourCountDto(val hour: Instant, val count: Long)
data class CacheRefreshDto(val at: Instant, val refreshed: Long, val failed: Long)
data class StepReportDto(val step: String, val reports: Long, val answers: Long)
data class CaseCompletionDto(val started: Long, val finished: Long)
data class NameCountDto(val name: String, val count: Long)
data class TextbookUsageDto(
    val contentKey: String,
    val readers: Long,
    val averagePage: Double,
    val averagePercent: Double?,
    val lastReadAt: Instant
)

/** The figures [KpiDto] carries beyond today's counts. */
data class KpiFigures(
    val activeUsersThisWeek: Long,
    val activeUsersThisMonth: Long,
    val signupsThisMonth: Long,
    val retention: RetentionDto,
    val streaks: StreaksDto,
    val totalQuestionsAnswered: Long,
    val questionTypes: List<TypeCountDto>,
    val readinessBands: List<BandCountDto>,
    val weakestStep: AccuracyDto?,
    val weakestTopics: List<AccuracyDto>,
    val unreviewedReports: Long,
    val claudeCallsThisWeek: Long,
    val claudeCallsThisMonth: Long,
    val claudeCostToday: Double,
    val claudeCostThisWeek: Double,
    val claudeCostThisMonth: Double,
    val claudeCallsWithoutTokens: Long,
    val rateLimitHitsByHour: List<HourCountDto>,
    val lastCacheRefresh: CacheRefreshDto?,
    val questionsWrittenToday: Long,
    val stepReportRates: List<StepReportDto>,
    val caseCompletion: CaseCompletionDto,
    val mostReportedDrugs: List<NameCountDto>,
    val mostFlaggedTopics: List<NameCountDto>
)

/** USD per million tokens. */
data class ClaudePrice(val input: Double, val output: Double)

private const val CACHE_WRITE_RATE = 1.25 // of the input price
private const val CACHE_READ_RATE = 0.05

/** What a call with no token count costs while there are none to average (PRD: 2,000 tokens at $3/M). */
private const val DEFAULT_CALL_COST = 0.006

/** The report form's reasons that say the question is clinically wrong. */
private val CLINICAL_REASONS = listOf("Clinically incorrect answer", "Wrong rationale")

private const val CLAUDE_EVENTS = "('CLAUDE_CALL', 'CLAUDE_CHAT')"

// Columns without a time zone hold the session's time, so they go through timestamptz to get the UTC day.
private const val ANSWERS = """
    SELECT user_id, CAST(attempted_at AS timestamptz) AS answered_at FROM question_attempts
    UNION ALL SELECT user_id, answered_at FROM ngn_results"""

/** Admin dashboard figures, summed in the database. Every time window is UTC. */
@Service
class KpiService(
    private val jdbc: JdbcTemplate,
    private val drugClassMatcher: DrugClassMatcher,
    private val caseStudyService: NGNCaseStudyService,
    environment: Environment,
    @Value("\${nclex.audit-log.retention-days:90}") private val auditRetentionDays: Long
) {
    private val mapper = ObjectMapper()
    private val prices: Map<String, ClaudePrice> = Binder.get(environment)
        .bind("nclex.claude.prices", Bindable.mapOf(String::class.java, ClaudePrice::class.java))
        .get()

    @Transactional(readOnly = true)
    fun figures(now: Instant = Instant.now()): KpiFigures {
        val today = now.truncatedTo(ChronoUnit.DAYS)
        val week = now.minus(7, ChronoUnit.DAYS)
        val month = now.minus(30, ChronoUnit.DAYS)
        val claude = claudeUse(today, week, month)
        return KpiFigures(
            activeUsersThisWeek = count("SELECT COUNT(*) FROM user_stats WHERE last_active_at > ?", week.sql()),
            activeUsersThisMonth = count("SELECT COUNT(*) FROM user_stats WHERE last_active_at > ?", month.sql()),
            signupsThisMonth = count("SELECT COUNT(*) FROM users WHERE created_at > ?", month.sql()),
            retention = retention(now),
            streaks = streaks(now),
            totalQuestionsAnswered = count(
                "SELECT (SELECT COUNT(*) FROM question_attempts) + (SELECT COUNT(*) FROM ngn_results)"
            ),
            questionTypes = questionTypes(),
            readinessBands = readinessBands(),
            weakestStep = weakest("ncjmm_scores", ReadinessScoreService.NCJMM_WEIGHTS.keys, 1).firstOrNull(),
            weakestTopics = weakest("topic_scores", ReadinessScoreService.NCLEX_WEIGHTS.keys, 5),
            unreviewedReports = count("SELECT COUNT(*) FROM question_reports WHERE status = 'PENDING'"),
            claudeCallsThisWeek = claude.callsThisWeek,
            claudeCallsThisMonth = claude.callsThisMonth,
            claudeCostToday = claude.costToday,
            claudeCostThisWeek = claude.costThisWeek,
            claudeCostThisMonth = claude.costThisMonth,
            claudeCallsWithoutTokens = claude.withoutTokens,
            rateLimitHitsByHour = rateLimitHits(now),
            lastCacheRefresh = lastCacheRefresh(),
            questionsWrittenToday = count(
                "SELECT COUNT(*) FROM generated_questions WHERE CAST(created_at AS timestamptz) >= ?", today.sql()
            ),
            stepReportRates = stepReportRates(),
            caseCompletion = caseCompletion(),
            mostReportedDrugs = mostReportedDrugs(),
            mostFlaggedTopics = mostFlaggedTopics()
        )
    }

    /** Where students are in each book, most read first. Positions are the client's own JSON. */
    fun textbookUsage(): List<TextbookUsageDto> = jdbc.query(
        """
        WITH positions AS (
            SELECT content_key, updated_at,
                   CASE WHEN jsonb_typeof(position->'page') = 'number'
                        THEN CAST(position->>'page' AS numeric) END AS page,
                   CASE WHEN jsonb_typeof(position->'totalPages') = 'number'
                        THEN CAST(position->>'totalPages' AS numeric) END AS pages
            FROM reading_positions
        )
        SELECT content_key,
               COUNT(*) AS readers,
               AVG(floor(page)) + 1 AS average_page,
               AVG(LEAST(100, (floor(page) + 1) * 100 / pages))
                   FILTER (WHERE pages BETWEEN 1 AND 100000) AS average_percent,
               MAX(updated_at) AS last_read_at
        FROM positions
        WHERE page >= 0 AND page < 100000
        GROUP BY content_key
        ORDER BY readers DESC, content_key
        """.trimIndent()
    ) { rs, _ ->
        TextbookUsageDto(
            contentKey = rs.getString("content_key"),
            readers = rs.getLong("readers"),
            averagePage = rs.getDouble("average_page"),
            averagePercent = rs.getBigDecimal("average_percent")?.toDouble(),
            lastReadAt = rs.instant("last_read_at")
        )
    }

    private fun Instant.sql() = atOffset(ZoneOffset.UTC)

    private fun ResultSet.instant(column: String): Instant = getTimestamp(column).toInstant()

    private fun count(sql: String, vararg args: Any): Long = jdbc.queryForObject(sql, Long::class.java, *args) ?: 0

    private fun nameCounts(sql: String, vararg args: Any): List<Pair<String, Long>> =
        jdbc.query(sql, { rs, _ -> rs.getString(1) to rs.getLong(2) }, *args)

    /**
     * Of the accounts at least 7 days old, those that did something on a later day within their first 7.
     * An account older than the audit log's retention is left out, as its first week is no longer all there.
     */
    private fun retention(now: Instant): RetentionDto = jdbc.queryForObject(
        """
        SELECT COUNT(*) AS cohort,
               COUNT(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM audit_log a
                   WHERE a.user_id = u.id AND (a.actor_id IS NULL OR a.actor_id = u.id)
                     AND CAST(a.created_at AT TIME ZONE 'UTC' AS date) > CAST(u.created_at AT TIME ZONE 'UTC' AS date)
                     AND a.created_at <= u.created_at + INTERVAL '7 days'
               )) AS returned
        FROM users u
        WHERE u.created_at <= ? AND u.created_at >= ?
        """.trimIndent(),
        { rs, _ -> RetentionDto(rs.getLong("cohort"), rs.getLong("returned"), auditRetentionDays) },
        now.minus(7, ChronoUnit.DAYS).sql(), now.minus(auditRetentionDays, ChronoUnit.DAYS).sql()
    )!!

    private fun streaks(now: Instant): StreaksDto {
        val today = now.atOffset(ZoneOffset.UTC).toLocalDate()
        // Days in a row share the same value of day minus its rank.
        return jdbc.queryForObject(
            """
            WITH days AS (
                SELECT DISTINCT user_id, CAST(answered_at AT TIME ZONE 'UTC' AS date) AS day
                FROM ($ANSWERS) answers
            ),
            runs AS (
                SELECT user_id, day - CAST(ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY day) AS int) AS run, day
                FROM days
                WHERE day <= CAST(? AS date)
            ),
            current AS (
                SELECT COUNT(*) AS length FROM runs
                GROUP BY user_id, run
                HAVING MAX(day) >= CAST(? AS date) - 1
            )
            SELECT (SELECT COUNT(*) FROM users) - COUNT(*) AS none,
                   COUNT(*) FILTER (WHERE length <= 3) AS short,
                   COUNT(*) FILTER (WHERE length BETWEEN 4 AND 7) AS middle,
                   COUNT(*) FILTER (WHERE length > 7) AS long
            FROM current
            """.trimIndent(),
            { rs, _ -> StreaksDto(rs.getLong("none"), rs.getLong("short"), rs.getLong("middle"), rs.getLong("long")) },
            today, today
        )!!
    }

    private fun questionTypes(): List<TypeCountDto> = nameCounts(
        """
        SELECT type, COUNT(*) FROM (
            SELECT q.question_type AS type FROM question_attempts a JOIN generated_questions q ON q.id = a.question_id
            UNION ALL SELECT 'ngn' FROM ngn_results
        ) answered
        GROUP BY type
        ORDER BY COUNT(*) DESC, type
        """.trimIndent()
    ).map { TypeCountDto(it.first, it.second) }

    private fun readinessBands(): List<BandCountDto> = READINESS_BANDS.mapIndexed { i, (band, from) ->
        val below = READINESS_BANDS.getOrNull(i + 1)?.second ?: Double.MAX_VALUE
        BandCountDto(
            band,
            count(
                "SELECT COUNT(*) FROM user_stats WHERE readiness_score > 0 AND readiness_score >= ? AND readiness_score < ?",
                from, below
            )
        )
    }

    /**
     * The [names] in the tallies of [column] with 10 or more answers over all students, least accurate
     * first. Old clients wrote free-form data there, so anything that isn't a sensible tally is left out.
     */
    private fun weakest(column: String, names: Collection<String>, limit: Int): List<AccuracyDto> = jdbc.query(
        """
        WITH entries AS (
            SELECT e.key AS name,
                   CASE WHEN jsonb_typeof(e.value->'correct') = 'number'
                        THEN CAST(e.value->>'correct' AS numeric) END AS correct,
                   CASE WHEN jsonb_typeof(e.value->'total') = 'number'
                        THEN CAST(e.value->>'total' AS numeric) END AS total
            FROM user_stats s
            CROSS JOIN LATERAL jsonb_each(
                CASE WHEN jsonb_typeof(s.$column) = 'object' THEN s.$column ELSE CAST('{}' AS jsonb) END
            ) e
            WHERE e.key IN (${names.joinToString { "?" }})
        )
        SELECT name, SUM(correct) AS correct, SUM(total) AS total
        FROM entries
        WHERE correct >= 0 AND correct <= total AND total <= 1000000
        GROUP BY name
        HAVING SUM(total) >= 10
        ORDER BY SUM(correct) / SUM(total), SUM(total) DESC, name
        LIMIT $limit
        """.trimIndent(),
        { rs, _ -> AccuracyDto(rs.getString("name"), rs.getDouble("correct"), rs.getLong("total")) },
        *names.toTypedArray()
    )

    private data class ClaudeUse(
        val callsThisWeek: Long,
        val callsThisMonth: Long,
        val costToday: Double,
        val costThisWeek: Double,
        val costThisMonth: Double,
        val withoutTokens: Long
    )

    /** Calls and tokens of one model family, each as today, week, month. */
    private class FamilyUse(
        val family: String,
        val calls: List<Long>,
        val told: List<Long>,
        val untold: List<Long>,
        val cost: List<Double>
    )

    private fun claudeUse(today: Instant, week: Instant, month: Instant): ClaudeUse {
        fun tokens(name: String) =
            "CASE WHEN jsonb_typeof(metadata->'$name') = 'number' THEN CAST(metadata->>'$name' AS numeric) ELSE 0 END"

        val windows = listOf("today", "week", "month")
        val sums = windows.joinToString(",\n") { w ->
            """
            COUNT(*) FILTER (WHERE in_$w) AS calls_$w,
            COUNT(*) FILTER (WHERE in_$w AND told) AS told_$w,
            COUNT(*) FILTER (WHERE in_$w AND NOT told AND NOT failed) AS untold_$w,
            COALESCE(SUM(input) FILTER (WHERE in_$w), 0) AS input_$w,
            COALESCE(SUM(output) FILTER (WHERE in_$w), 0) AS output_$w,
            COALESCE(SUM(cache_write) FILTER (WHERE in_$w), 0) AS write_$w,
            COALESCE(SUM(cache_read) FILTER (WHERE in_$w), 0) AS read_$w
            """
        }
        val families = jdbc.query(
            """
            WITH calls AS (
                SELECT CASE WHEN lower(metadata->>'model') LIKE '%haiku%' THEN 'haiku'
                            WHEN lower(metadata->>'model') LIKE '%opus%' THEN 'opus'
                            ELSE 'sonnet' END AS family,
                       COALESCE(jsonb_typeof(metadata->'inputTokens') = 'number'
                           OR jsonb_typeof(metadata->'outputTokens') = 'number', FALSE) AS told,
                       COALESCE(metadata->>'failed' = 'true', FALSE) AS failed,
                       ${tokens("inputTokens")} AS input,
                       ${tokens("outputTokens")} AS output,
                       ${tokens("cacheWriteTokens")} AS cache_write,
                       ${tokens("cacheReadTokens")} AS cache_read,
                       created_at >= ? AS in_today,
                       created_at >= ? AS in_week,
                       TRUE AS in_month
                FROM audit_log
                WHERE event_type IN $CLAUDE_EVENTS AND created_at >= ?
            )
            SELECT family, $sums
            FROM calls
            GROUP BY family
            """.trimIndent(),
            { rs, _ ->
                val family = rs.getString("family")
                val price = prices[family] ?: prices.getValue("sonnet")
                FamilyUse(
                    family,
                    windows.map { rs.getLong("calls_$it") },
                    windows.map { rs.getLong("told_$it") },
                    windows.map { rs.getLong("untold_$it") },
                    windows.map {
                        (rs.getDouble("input_$it") * price.input +
                            rs.getDouble("write_$it") * price.input * CACHE_WRITE_RATE +
                            rs.getDouble("read_$it") * price.input * CACHE_READ_RATE +
                            rs.getDouble("output_$it") * price.output) / 1_000_000
                    }
                )
            },
            today.sql(), week.sql(), month.sql()
        )

        val told = families.sumOf { it.told[2] }
        val average = if (told > 0) families.sumOf { it.cost[2] } / told else DEFAULT_CALL_COST
        fun cost(window: Int) = families.sumOf { it.cost[window] + it.untold[window] * average }
        return ClaudeUse(
            callsThisWeek = families.sumOf { it.calls[1] },
            callsThisMonth = families.sumOf { it.calls[2] },
            costToday = cost(0),
            costThisWeek = cost(1),
            costThisMonth = cost(2),
            withoutTokens = families.sumOf { it.untold[2] }
        )
    }

    /** The 24 clock hours up to and including the current one. */
    private fun rateLimitHits(now: Instant): List<HourCountDto> {
        val first = now.truncatedTo(ChronoUnit.HOURS).minus(23, ChronoUnit.HOURS)
        val hits = jdbc.query(
            """
            SELECT CAST(floor(EXTRACT(EPOCH FROM created_at) / 3600) AS bigint) AS hour, COUNT(*) AS hits
            FROM audit_log
            WHERE event_type = 'RATE_LIMIT_HIT' AND created_at >= ?
            GROUP BY 1
            """.trimIndent(),
            { rs, _ -> rs.getLong("hour") to rs.getLong("hits") },
            first.sql()
        ).toMap()
        return (0L..23L).map {
            val hour = first.plus(it, ChronoUnit.HOURS)
            HourCountDto(hour, hits[hour.epochSecond / 3600] ?: 0)
        }
    }

    private fun lastCacheRefresh(): CacheRefreshDto? = jdbc.query(
        """
        SELECT created_at, CAST(metadata AS text) AS metadata FROM audit_log
        WHERE event_type = 'CACHE_REFRESH_COMPLETE'
        ORDER BY created_at DESC
        LIMIT 1
        """.trimIndent()
    ) { rs, _ ->
        val metadata = mapper.readTree(rs.getString("metadata"))
        CacheRefreshDto(
            rs.instant("created_at"),
            metadata.path("totalSuccess").asLong(),
            metadata.path("totalFailed").asLong()
        )
    }.firstOrNull()

    private fun stepReportRates(): List<StepReportDto> {
        val reports = nameCounts(
            """
            SELECT replace(lower(btrim(question_data->>'ncjmmStep')), ' ', '_') AS step, COUNT(*)
            FROM question_reports
            WHERE report_reason IN (${CLINICAL_REASONS.joinToString { "?" }})
              AND jsonb_typeof(question_data->'ncjmmStep') = 'string'
            GROUP BY 1
            """.trimIndent(),
            *CLINICAL_REASONS.toTypedArray()
        ).toMap()
        val answers = nameCounts(
            """
            SELECT step, COUNT(*) FROM (
                SELECT q.ncjmm_step AS step FROM question_attempts a
                JOIN generated_questions q ON q.id = a.question_id
                UNION ALL SELECT ncjmm_step FROM ngn_results
            ) answered
            WHERE step IS NOT NULL
            GROUP BY step
            """.trimIndent()
        ).toMap()
        return QuestionGenerationService.NCJMM_STEPS.map { StepReportDto(it, reports[it] ?: 0, answers[it] ?: 0) }
    }

    /**
     * Built-in cases only: generated ones vary in length. Finished means the case's last question is
     * answered, which is its evaluate_outcomes step where it has one.
     */
    private fun caseCompletion(): CaseCompletionDto {
        val ends = caseStudyService.builtInCaseEnds()
        return jdbc.queryForObject(
            """
            SELECT COUNT(*) AS started, COUNT(*) FILTER (WHERE finished) AS finished
            FROM (
                SELECT bool_or((case_id, question_id) IN (${ends.keys.joinToString { "(?, ?)" }})) AS finished
                FROM ngn_results
                WHERE case_id IN (${ends.keys.joinToString { "?" }})
                GROUP BY user_id, case_id
            ) cases
            """.trimIndent(),
            { rs, _ -> CaseCompletionDto(rs.getLong("started"), rs.getLong("finished")) },
            *(ends.flatMap { listOf(it.key, it.value) } + ends.keys).toTypedArray()
        )!!
    }

    // Matching names needs the app's lists, so this one reads the stems themselves.
    private fun mostReportedDrugs(): List<NameCountDto> = jdbc.queryForList(
        "SELECT question_data->>'stem' FROM question_reports WHERE jsonb_typeof(question_data->'stem') = 'string'",
        String::class.java
    )
        .flatMap { drugClassMatcher.drugsIn(it!!, ContentCatalogue.DRUGS) }
        .groupingBy { it }
        .eachCount()
        .map { NameCountDto(it.key, it.value.toLong()) }
        .sortedWith(compareByDescending<NameCountDto> { it.count }.thenBy { it.name })
        .take(5)

    private fun mostFlaggedTopics(): List<NameCountDto> = nameCounts(
        """
        SELECT topic, COUNT(*) FROM flagged_questions
        WHERE category IN (${FlagCategory.STUDENT_FLAGS.joinToString { "?" }})
        GROUP BY topic
        ORDER BY COUNT(*) DESC, topic
        LIMIT 5
        """.trimIndent(),
        *FlagCategory.STUDENT_FLAGS.map { it.name }.toTypedArray()
    ).map { NameCountDto(it.first, it.second) }
}
