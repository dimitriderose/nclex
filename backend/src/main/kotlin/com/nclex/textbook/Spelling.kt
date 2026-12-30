package com.nclex.textbook

import com.nclex.content.ContentCatalogue

// Shorter words are too close to too many others.
private const val MIN_MISSPELT = 5
private const val MIN_CANDIDATE = 4
private const val MIN_SHARED_STEM = 5

// From this length a word may be two letters out, and one letter out in its first.
private const val LONG_WORD = 8

/** Real terms, which the books may lack: each would else be taken for a misspelling of another. */
private val KNOWN_TERMS: Set<String> by lazy {
    val drugs = buildList {
        ContentCatalogue.DRUGS.forEach { name -> forEachWord(name) { word, _, _ -> add(word) } }
    }
    val others = checkNotNull(SoughtWord::class.java.getResourceAsStream("/textbook/not-typos.txt")) {
        "textbook/not-typos.txt is missing"
    }.bufferedReader().readLines().map { it.trim() }.filterNot { it.startsWith("#") }
    (drugs + others).filterTo(HashSet()) { it.length >= MIN_CANDIDATE }
}

private val KNOWN_FORMS: Set<String> by lazy { KNOWN_TERMS.mapTo(HashSet(), ::normalised) }

/**
 * The word of [indexed] that [word] is most likely a misspelling of, or null if it may not be one, if
 * different words are as close, or if a known term that [indexed] lacks is. [indexed] is in order, and
 * [sections] says how many have a word.
 * The [last] word of a query may be a known term half typed.
 */
internal fun closestSpelling(word: String, last: Boolean, indexed: Array<String>, sections: (String) -> Int): String? {
    if (word.length < MIN_MISSPELT || !word.all(Char::isLetter)) return null
    if (normalised(word) in KNOWN_FORMS || last && KNOWN_TERMS.any { it.startsWith(word) }) return null

    var closest = if (word.length < LONG_WORD) 1 else 2
    val found = mutableListOf<String>()
    for (candidate in indexed) {
        val distance = distanceWithin(word, candidate, closest) ?: continue
        if (distance < closest) found.clear()
        closest = distance
        found.add(candidate)
    }

    // The word meant may be one the books lack: then theirs is only its neighbour.
    val written = found.mapTo(HashSet(), ::normalised)
    val meantAnother = KNOWN_TERMS.any {
        distanceWithin(word, it, closest) != null && indexed.binarySearch(it) < 0 && normalised(it) !in written
    }
    if (meantAnother) return null

    val stem = maxOf(MIN_SHARED_STEM, word.length - 2)
    val oneWord = found.distinctBy(::normalised).size == 1 || found.distinctBy { it.take(stem) }.size == 1
    return if (oneWord) found.maxBy(sections) else null
}

/** How far [candidate] is from [word], or null if further than [closest] or no respelling of it. */
private fun distanceWithin(word: String, candidate: String, closest: Int): Int? {
    if (candidate.length < MIN_CANDIDATE) return null
    // Only a long word, one letter out, may be wrong in its first.
    val limit = when {
        candidate[0] == word[0] -> closest
        word.length >= LONG_WORD -> 1
        else -> return null
    }
    if (kotlin.math.abs(candidate.length - word.length) > limit || opposites(word, candidate)) return null
    if (!candidate.all(Char::isLetter)) return null
    return distance(word, candidate, limit).takeIf { it <= limit }
}

private fun opposites(a: String, b: String) =
    a.startsWith("hyper") && b.startsWith("hypo") || a.startsWith("hypo") && b.startsWith("hyper")

/**
 * How many letters must be added, dropped, changed or swapped with a neighbour to turn [a] into [b].
 * Any number over [limit] stands for "more than that".
 */
private fun distance(a: String, b: String, limit: Int): Int {
    var twoBack = IntArray(b.length + 1)
    var previous = IntArray(b.length + 1) { it }
    var row = IntArray(b.length + 1)
    for (i in 1..a.length) {
        row[0] = i
        var least = i
        for (j in 1..b.length) {
            val changed = previous[j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1
            var cost = minOf(changed, previous[j] + 1, row[j - 1] + 1)
            if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1]) cost = minOf(cost, twoBack[j - 2] + 1)
            row[j] = cost
            least = minOf(least, cost)
        }
        if (least > limit) return least
        val spare = twoBack
        twoBack = previous
        previous = row
        row = spare
    }
    return previous[b.length]
}
