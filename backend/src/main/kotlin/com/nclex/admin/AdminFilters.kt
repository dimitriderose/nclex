package com.nclex.admin

import com.nclex.exception.ValidationException
import com.nclex.model.UserRole
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.format.DateTimeParseException

// Stand-ins for "no limit", so that no query has to pass Postgres a null it can't type.
private val EARLIEST: Instant = Instant.EPOCH
private val LATEST: Instant = Instant.parse("9999-12-31T00:00:00Z")

/** Readiness bands, lowest first, as ReadinessScoreService.classifyBand draws them: name to lower bound. */
internal val READINESS_BANDS = listOf("Low" to 0.0, "Borderline" to 60.0, "High" to 75.0, "Very High" to 90.0)

/** Below any real score: a score of 0 means there is none yet. */
private const val ANY_SCORE = 1e-300

private fun day(value: String?, name: String): LocalDate? {
    if (value.isNullOrBlank()) return null
    val day = try {
        LocalDate.parse(value)
    } catch (e: DateTimeParseException) {
        null
    }
    return day?.takeIf { it.year in 1..9998 } ?: throw ValidationException("$name must be a date like 2026-01-31")
}

/** Whole UTC days, both inclusive, as the half-open span [start, end). */
data class DaySpan(val start: Instant = EARLIEST, val end: Instant = LATEST) {
    companion object {
        fun parse(from: String?, to: String?, fromName: String, toName: String) = DaySpan(
            day(from, fromName)?.atStartOfDay()?.toInstant(ZoneOffset.UTC) ?: EARLIEST,
            day(to, toName)?.plusDays(1)?.atStartOfDay()?.toInstant(ZoneOffset.UTC) ?: LATEST
        )
    }
}

/** The user list's filters. Scores are matched as [minScore, maxScore), with no score counting as 0. */
data class UserFilters(
    val roles: List<UserRole> = UserRole.entries,
    val created: DaySpan = DaySpan(),
    val minScore: Double = 0.0,
    val maxScore: Double = Double.MAX_VALUE
) {
    companion object {
        fun parse(role: String?, createdFrom: String?, createdTo: String?, readiness: String?): UserFilters {
            val roles = if (role.isNullOrBlank()) {
                UserRole.entries
            } else {
                listOf(
                    UserRole.entries.find { it.name.equals(role, ignoreCase = true) }
                        ?: throw ValidationException("role must be USER or ADMIN")
                )
            }
            val (min, max) = when {
                readiness.isNullOrBlank() -> 0.0 to Double.MAX_VALUE
                readiness.equals("none", ignoreCase = true) -> 0.0 to ANY_SCORE
                else -> {
                    val band = READINESS_BANDS.indexOfFirst { it.first.equals(readiness, ignoreCase = true) }
                    if (band < 0) throw ValidationException("readiness must be Low, Borderline, High, Very High or none")
                    maxOf(READINESS_BANDS[band].second, ANY_SCORE) to
                        (READINESS_BANDS.getOrNull(band + 1)?.second ?: Double.MAX_VALUE)
                }
            }
            return UserFilters(roles, DaySpan.parse(createdFrom, createdTo, "createdFrom", "createdTo"), min, max)
        }
    }
}

data class ReportFilters(val reason: String? = null, val topic: String? = null, val created: DaySpan = DaySpan()) {
    companion object {
        fun parse(reason: String?, topic: String?, from: String?, to: String?) = ReportFilters(
            reason?.ifBlank { null }, topic?.ifBlank { null }, DaySpan.parse(from, to, "from", "to")
        )
    }
}

/** A LIKE pattern (escaped with \) that finds [text] anywhere, its % and _ taken literally. */
internal fun containsPattern(text: String): String =
    "%" + text.lowercase().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"

/** Who sent a report, without giving the address away. */
internal fun reporterLabel(email: String): String = email.take(3) + "***"

/** A CSV field. A spreadsheet would run one starting like a formula, so that gets an apostrophe first. */
internal fun csvCell(value: String): String {
    val safe = if (value.firstOrNull() in listOf('=', '+', '-', '@', '\t', '\r')) "'$value" else value
    return if (safe.any { it in ",\"\r\n" }) "\"${safe.replace("\"", "\"\"")}\"" else safe
}
