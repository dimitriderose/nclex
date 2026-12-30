package com.nclex.textbook

import java.util.BitSet

/** A word of a search box query: [keys] are the indexed words that count as it. */
internal class SoughtWord(val text: String, val keys: Set<String>) {
    /** The keys as [TextbookIndex] knows them. */
    val terms: Set<String> = keys.filter(::says).map(::normalised).toSet()
}

// Below this the last word of a query is taken as whole.
private const val MIN_PREFIX = 3
private const val SNIPPET_CHARS = 160
private const val SNIPPET_LEAD = 40

/**
 * Which sections have which word, as written: unlike [TextbookIndex] it keeps the words that say
 * little, and can tell what a half-typed word may become.
 */
internal class TextbookWords(titles: List<String>, parts: List<String>, bodies: Sequence<String>) {
    private val anywhere = HashMap<String, BitSet>()
    private val titled = HashMap<String, BitSet>()
    private val sorted: Array<String>
    // The words that differ only in their ending, under the form they share.
    private val forms: Map<String, List<String>>

    init {
        fun add(map: HashMap<String, BitSet>, text: CharSequence, doc: Int) =
            forEachWord(text) { word, _, _ -> map.getOrPut(word) { BitSet() }.set(doc) }
        bodies.forEachIndexed { doc, body ->
            add(anywhere, body, doc)
            add(anywhere, titles[doc], doc)
            add(anywhere, parts[doc], doc)
            // Without the section number.
            add(titled, titles[doc].substringAfter(' '), doc)
        }
        sorted = anywhere.keys.toTypedArray().apply { sort() }
        forms = sorted.groupBy(::normalised)
    }

    /** The words of [query], the last of which may be only half typed. */
    fun parse(query: String): List<SoughtWord> {
        val typed = buildList { forEachWord(query) { word, _, _ -> add(word) } }
        return typed.mapIndexed { i, word ->
            val keys = forms[normalised(word)].orEmpty().toHashSet()
            if (i == typed.lastIndex && word.length >= MIN_PREFIX) keys += startingWith(word)
            SoughtWord(word, keys)
        }.distinctBy { it.text }
    }

    private fun startingWith(prefix: String): List<String> {
        var at = sorted.binarySearch(prefix).let { if (it < 0) -it - 1 else it }
        return buildList { while (at < sorted.size && sorted[at].startsWith(prefix)) add(sorted[at++]) }
    }

    /** The sections that have every one of [words]. */
    fun find(words: List<SoughtWord>): List<Int> {
        val sets = words.map { word -> BitSet().apply { word.keys.forEach { or(anywhere.getValue(it)) } } }
        val all = sets.firstOrNull() ?: return emptyList()
        sets.drop(1).forEach(all::and)
        return all.stream().toArray().toList()
    }

    fun inTitle(doc: Int, word: SoughtWord) = word.keys.any { titled[it]?.get(doc) == true }
}

private class Hit(val start: Int, val end: Int, val word: Int)

/**
 * About [SNIPPET_CHARS] characters of [text] where the most of [words] are close together, cut between
 * words, and the words of it that matched.
 */
internal fun snippet(text: String, words: List<SoughtWord>): Pair<String, List<String>> {
    val flat = text.replace('\n', ' ')
    val hits = buildList {
        forEachWord(flat) { word, start, end ->
            val at = words.indexOfFirst { word in it.keys }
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
    val matches = hits.filter { it.start >= from && it.end <= to }.map { flat.substring(it.start, it.end) }
    return snippet to matches.distinctBy { it.lowercase() }
}
