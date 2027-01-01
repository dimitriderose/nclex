package com.nclex.exam

import com.nclex.model.GeneratedQuestion
import com.nclex.stats.fullOrNothing
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

// Same limits as the frontend's scoreDosage. The share keeps a tenth from passing a wrong small dose.
private const val DEFAULT_DOSAGE_TOLERANCE = 0.1
private const val MAX_DOSAGE_ERROR = 0.05
private const val ROUNDING_SLACK = 1e-9

/** Full marks. Anything less is not correct. */
internal fun gradeAnswer(question: GeneratedQuestion, selected: List<String>): Boolean =
    answerCredit(question, selected) == 1.0

/**
 * From 0 to 1. A select-all answer gets a point per right pick and loses one per wrong pick, never
 * below 0, out of the number of right answers; the rest are all or nothing. [selected] holds option
 * ids, or for a dosage question the one typed number.
 */
internal fun answerCredit(question: GeneratedQuestion, selected: List<String>): Double {
    val correctOptionIds = (question.correctAnswer["correctOptionIds"] as? List<*>)
        ?.filterIsInstance<String>()
        ?.toSet()
        .orEmpty()
    return when (question.questionType) {
        "dosage" -> fullOrNothing(gradeDosage(question.correctAnswer["calculation"] as? Map<*, *>, selected))
        "sata" -> selectAllCredit(correctOptionIds, selected.toSet())
        else -> fullOrNothing(selected.singleOrNull() in correctOptionIds)
    }
}

private fun selectAllCredit(correct: Set<String>, picked: Set<String>): Double {
    if (correct.isEmpty()) return 0.0
    val right = picked.count { it in correct }
    return max(0, right - (picked.size - right)).toDouble() / correct.size
}

private fun gradeDosage(calculation: Map<*, *>?, selected: List<String>): Boolean {
    val expected = (calculation?.get("correctAnswer") as? Number)?.toDouble() ?: return false
    // BigDecimal, because Double also reads forms such as "5d" and "Infinity".
    val typed = selected.singleOrNull()?.trim()?.toBigDecimalOrNull()?.toDouble() ?: return false
    if (!typed.isFinite() || typed <= 0) return false
    val tolerance = (calculation["tolerance"] as? Number)?.toDouble()?.takeUnless { it == 0.0 }
        ?: DEFAULT_DOSAGE_TOLERANCE
    return abs(typed - expected) <= min(tolerance, MAX_DOSAGE_ERROR * expected) + ROUNDING_SLACK
}
