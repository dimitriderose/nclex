package com.nclex.stats

import kotlin.math.abs
import kotlin.math.roundToLong

// Far above the error that adding doubles leaves, far below the smallest share of a mark.
private const val CREDIT_SLACK = 1e-9

/** What an answer earns when nothing says more than whether it was fully right. */
fun fullOrNothing(correct: Boolean): Double = if (correct) 1.0 else 0.0

/** From 0 to 1, and full exactly when [correct]. */
fun isValidCredit(credit: Double, correct: Boolean): Boolean =
    credit in 0.0..1.0 && correct == (credit > 1 - CREDIT_SLACK)

/**
 * The credit saved on a free-form entry (practice history or an exam answer). One without a usable
 * `credit` goes by `correct`, as every entry did before answers could earn part of a mark.
 */
fun entryCredit(entry: Map<String, Any?>, correct: Boolean = entry["correct"] == true): Double =
    (entry["credit"] as? Number)?.toDouble()?.takeIf { isValidCredit(it, correct) } ?: fullOrNothing(correct)

/** A sum of shares, made whole again where it should be: three thirds are 1. */
fun wholeIfClose(sum: Double): Double {
    val whole = sum.roundToLong().toDouble()
    return if (abs(sum - whole) < CREDIT_SLACK) whole else sum
}

fun addCredit(sum: Double, credit: Double): Double = wholeIfClose(sum + credit)

fun <T> Iterable<T>.sumCredit(credit: (T) -> Double): Double = wholeIfClose(sumOf(credit))

/** For JSON: a whole number of marks is written without a decimal point, as before. */
fun marks(value: Double): Number = if (value == value.toInt().toDouble()) value.toInt() else value
