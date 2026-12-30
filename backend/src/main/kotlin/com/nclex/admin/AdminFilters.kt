package com.nclex.admin

import com.nclex.exception.ValidationException
import com.nclex.model.UserRole
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeParseException

// Stand-ins for "no limit", so that no query has to pass Postgres a null it can't type.
private val EARLIEST: Instant = Instant.EPOCH
private val LATEST: Instant = Instant.parse("9999-12-31T00:00:00Z")

/** Readiness bands, lowest first, as ReadinessScoreService.classifyBand draws them: name to lower bound. */
internal val READINESS_BANDS = listOf("Low" to 0.0, "Borderline" to 60.0, "High" to 75.0, "Very High" to 90.0)

/** Below any real score: a score of 0 means there is none yet. */
private const val ANY_SCORE = 1e-300

private fun instant(value: String?, name: String): Instant? {
    if (value.isNullOrBlank()) return null
    val instant = try {
        Instant.parse(value)
    } catch (e: DateTimeParseException) {
        null
    }
    // Postgres can't take every year Java can.
    return instant?.takeIf { it.atOffset(ZoneOffset.UTC).year in 1..9999 }
        ?: throw ValidationException("$name must be a time like 2026-01-31T00:00:00Z")
}

/** The half-open span [start, end). The client picks the instants, as the days are the admin's local ones. */
data class TimeSpan(val start: Instant = EARLIEST, val end: Instant = LATEST) {
    companion object {
        fun parse(from: String?, to: String?, fromName: String, toName: String) =
            TimeSpan(instant(from, fromName) ?: EARLIEST, instant(to, toName) ?: LATEST)
    }
}

/** The user list's filters. Scores are matched as [minScore, maxScore), with no score counting as 0. */
data class UserFilters(
    val roles: List<UserRole> = UserRole.entries,
    val created: TimeSpan = TimeSpan(),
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
            return UserFilters(roles, TimeSpan.parse(createdFrom, createdTo, "createdFrom", "createdTo"), min, max)
        }
    }
}

data class ReportFilters(val reason: String? = null, val topic: String? = null, val created: TimeSpan = TimeSpan()) {
    companion object {
        fun parse(reason: String?, topic: String?, from: String?, to: String?) = ReportFilters(
            reason?.ifBlank { null }, topic?.ifBlank { null }, TimeSpan.parse(from, to, "from", "to")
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
