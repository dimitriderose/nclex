package com.nclex.textbook

import java.util.BitSet

// The only words a search box query is not ordered or marked by. Unlike a question's, its other words
// are all meant, down to the "k" of "vitamin k".
private val FUNCTION_WORDS = """
    a about am an and are as at be been being but by can could did do does for from had has have he her
    him his how i if in into is it its may me might must my nor of on onto or our shall she should so
    than that the their them then there these they this those to us was we were what when where whether
    which while who whom whose why will with without would you your
""".trim().split(Regex("\\s+")).toHashSet()

private val GREEK_NAMES = setOf("alpha", "beta")
private val NUMBERED_NAME = Regex("(alpha|beta)[0-9]+")

/**
 * [forEachWord] for the search box, where "beta 2" is the same name as "beta-2" and "beta2". With
 * [plain], such a name is also given as "beta", at the same place.
 */
private fun forEachSearchWord(text: CharSequence, plain: Boolean, action: (word: String, start: Int, end: Int) -> Unit) {
    // A "beta" or "alpha" whose number may be the next word.
    var held: String? = null
    var heldStart = 0
    var heldEnd = 0
    fun give(word: String, start: Int, end: Int) {
        action(word, start, end)
        if (plain) NUMBERED_NAME.matchEntire(word)?.let { action(it.groupValues[1], start, end) }
    }
    forEachWord(text) { word, start, end ->
        val name = held
        held = null
        if (name != null && word.length == 1 && word[0].isDigit() && start == heldEnd + 1 && text[heldEnd].isWhitespace()) {
            give(name + word, heldStart, end)
        } else {
            if (name != null) give(name, heldStart, heldEnd)
            if (word in GREEK_NAMES) {
                held = word
                heldStart = start
                heldEnd = end
            } else give(word, start, end)
        }
    }
    held?.let { give(it, heldStart, heldEnd) }
}

private fun termOf(word: String) = if (word in FUNCTION_WORDS) null else normalised(word)

/**
 * A word of a search box query. [exact] are the indexed words that are a form of it, and [longer] the
 * ones that only start with it.
 */
internal class SoughtWord(val text: String, val exact: Set<String>, val longer: Set<String>) {
    val telling = text !in FUNCTION_WORDS
}

/** A query respelt: [replaced] are the words of the original that were changed, as typed there. */
internal class Correction(val query: String, val replaced: List<String>)

// Below this the last word of a query is taken as whole.
private const val MIN_PREFIX = 3
private const val SNIPPET_CHARS = 160
private const val SNIPPET_LEAD = 40

/**
 * Which sections have which word, as written: unlike the index that answers questions it keeps the
 * words that say little, and can tell what a half-typed word may become.
 */
internal class TextbookWords(titles: List<String>, parts: List<String>, bodies: Sequence<String>) {
    private val anywhere = HashMap<String, BitSet>()
    private val titled = HashMap<String, BitSet>()
    private val sections = titles.size
    private val sorted: Array<String>
    private val index: TextbookIndex
    // The words of each title that say something, without the section number.
    private val titleWords = titles.map { title ->
        buildSet {
            forEachSearchWord(title.substringAfter(' '), plain = false) { word, _, _ -> if (word !in FUNCTION_WORDS) add(word) }
        }
    }
    // The words that differ only in their ending, under the form they share.
    private val forms: Map<String, List<String>>

    init {
        fun add(map: HashMap<String, BitSet>, text: CharSequence, doc: Int) =
            forEachSearchWord(text, plain = true) { word, _, _ -> map.getOrPut(word) { BitSet() }.set(doc) }
        bodies.forEachIndexed { doc, body ->
            add(anywhere, body, doc)
            add(anywhere, titles[doc], doc)
            add(anywhere, parts[doc], doc)
            // Without the section number.
            add(titled, titles[doc].substringAfter(' '), doc)
        }
        sorted = anywhere.keys.toTypedArray().apply { sort() }
        forms = sorted.groupBy(::normalised)
        index = TextbookIndex(titles, parts, bodies) { text, action ->
            forEachSearchWord(text, plain = true) { word, _, _ -> termOf(word)?.let(action) }
        }
    }

    /** The words of [query], the last of which may be only half typed. */
    fun parse(query: String): List<SoughtWord> {
        val typed = buildList { forEachSearchWord(query, plain = false) { word, _, _ -> add(word) } }
        return typed.mapIndexed { i, word ->
            val exact = forms[normalised(word)].orEmpty().toHashSet()
            val halfTyped = i == typed.lastIndex && word.length >= MIN_PREFIX
            SoughtWord(word, exact, if (halfTyped) startingWith(word).filterTo(HashSet()) { it !in exact } else emptySet())
        }.distinctBy { it.text }
    }

    /**
     * [query] with each word the books lack respelt as the closest of theirs, or null if there is no
     * such word or one of them has no clear respelling.
     */
    fun correct(query: String): Correction? {
        val missing = parse(query).filter { it.exact.isEmpty() && it.longer.isEmpty() }.mapTo(HashSet()) { it.text }
        if (missing.isEmpty()) return null
        val typed = buildList { forEachSearchWord(query, plain = false) { word, start, end -> add(word to (start until end)) } }
        val spellings = missing.associateWith { word ->
            closestSpelling(word, word == typed.last().first, sorted) { anywhere.getValue(it).cardinality() }
                ?: return null
        }
        val wrong = typed.filter { it.first in missing }
        val corrected = StringBuilder(query)
        // From the end, so that the places before stay right.
        wrong.asReversed().forEach { (word, at) -> corrected.replace(at.first, at.last + 1, spellings.getValue(word)) }
        return Correction(corrected.toString(), wrong.distinctBy { it.first }.map { query.substring(it.second) })
    }

    private fun startingWith(prefix: String): List<String> {
        var at = sorted.binarySearch(prefix).let { if (it < 0) -it - 1 else it }
        return buildList { while (at < sorted.size && sorted[at].startsWith(prefix)) add(sorted[at++]) }
    }

    private fun having(keys: Set<String>) = BitSet().apply { keys.forEach { or(anywhere.getValue(it)) } }

    /** The sections that have every one of [words]. */
    fun find(words: List<SoughtWord>): List<Int> {
        val sets = words.map { having(it.exact).apply { or(having(it.longer)) } }
        val all = sets.firstOrNull() ?: return emptyList()
        sets.drop(1).forEach(all::and)
        return all.stream().toArray().toList()
    }

    /**
     * [found] best first: those with more of [words] as typed, then with more of them in the title,
     * then those whose title is the query and no more, then by relevance. A longer word counts only in
     * a section that has no form of the typed one.
     */
    fun rank(found: List<Int>, words: List<SoughtWord>): List<Int> {
        val asTyped = IntArray(sections)
        val inTitle = IntArray(asTyped.size)
        val relevance = DoubleArray(asTyped.size)
        for (word in words) {
            val exact = having(word.exact)
            found.forEach { doc ->
                if (exact[doc]) asTyped[doc]++
                if ((if (exact[doc]) word.exact else word.longer).any { titled[it]?.get(doc) == true }) inTitle[doc]++
            }
            val (with, without) = found.partition { exact[it] }
            for ((docs, keys) in listOf(with to word.exact, without to word.longer)) {
                val best = DoubleArray(docs.size)
                for (term in keys.mapNotNullTo(HashSet(), ::termOf)) {
                    index.scores(listOf(QueryTerm(term, 1.0, 1)), docs).forEachIndexed { i, score -> best[i] = maxOf(best[i], score) }
                }
                docs.forEachIndexed { i, doc -> relevance[doc] += best[i] }
            }
        }
        val asked = words.mapNotNullTo(HashSet()) { termOf(it.text) }
        found.forEach { relevance[it] *= index.populationWeight(it, asked) }
        return found.sortedWith(
            compareByDescending<Int> { asTyped[it] }
                .thenByDescending { inTitle[it] }
                .thenByDescending { named(it, words) }
                .thenByDescending { relevance[it] }
        )
    }

    /** 2 if the title of [doc] is [words] as typed, 1 if it is forms of them, else 0. */
    private fun named(doc: Int, words: List<SoughtWord>): Int {
        val title = titleWords[doc]
        return when {
            title.size != words.size -> 0
            words.all { it.text in title } -> 2
            keysIn(doc, words).all { keys -> keys.any { it in title } } -> 1
            else -> 0
        }
    }

    /** For each of [words], the indexed words that stand for it in [doc]: longer ones only for want of its own. */
    fun keysIn(doc: Int, words: List<SoughtWord>): List<Set<String>> =
        words.map { word -> if (word.exact.any { anywhere.getValue(it)[doc] }) word.exact else word.longer }
}

private class Hit(val start: Int, val end: Int, val word: Int)

/**
 * About [SNIPPET_CHARS] characters of [text] where the most of [words] are close together, cut between
 * words, and the words of it that matched.
 */
internal fun snippet(text: String, words: List<Set<String>>): Pair<String, List<String>> {
    val flat = text.replace('\n', ' ')
    val hits = buildList {
        forEachSearchWord(flat, plain = true) { word, start, end ->
            val at = words.indexOfFirst { word in it }
            if (at >= 0) add(Hit(start, end, at))
        }
    }
    // The first place with the most different words. Only the title may have matched.
    var best = 0
    var most = 0
    val inWindow = IntArray(words.size)
    var different = 0
    var next = 0
    for (hit in hits) {
        while (next < hits.size && hits[next].end <= hit.start + SNIPPET_CHARS - SNIPPET_LEAD) {
            if (inWindow[hits[next++].word]++ == 0) different++
        }
        if (different > most) {
            most = different
            best = hit.start
        }
        if (--inWindow[hit.word] == 0) different--
    }

    var from = maxOf(0, minOf(best - SNIPPET_LEAD, flat.length - SNIPPET_CHARS))
    while (from in 1 until best && flat[from - 1] != ' ') from++
    var to = minOf(flat.length, from + SNIPPET_CHARS)
    if (to < flat.length) to = flat.lastIndexOf(' ', to).takeIf { it > from } ?: to
    val cut = flat.substring(from, to).trim()
    val snippet = (if (from > 0) "…" else "") + cut + (if (to < flat.length) "…" else "")
    // "beta 2" is marked as two words, as the page sees it.
    val matches = hits.filter { it.start >= from && it.end <= to }.flatMap { flat.substring(it.start, it.end).split(' ') }
    return snippet to matches.distinctBy { it.lowercase() }
}
