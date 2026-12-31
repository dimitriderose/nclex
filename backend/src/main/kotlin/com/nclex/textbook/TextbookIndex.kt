package com.nclex.textbook

import kotlin.math.ln

/** A word of a search: [boost] is how much it counts, [count] how often it was given. */
internal class QueryTerm(val term: String, val boost: Double, val count: Int)

// Chapters about mothers, babies and children.
private val MATERNAL_CHILD_PARTS = setOf(
    "Antepartum Care", "Labor & Delivery Care", "Postpartum Care", "High-Risk Perinatal Client Care",
    "Healthy Newborn Care", "High-Risk Newborn Care", "Nursing Care for Infancy Through Adolescence",
    "Planning Care For The Ill Child", "Congenital Heart Defects", "Childhood Respiratory Disorders",
    "Other Childhood Disorders"
)

private val MATERNAL_CHILD_TERMS = termsOf(
    "newborn neonatal neonate infant infancy baby child children childhood pediatric toddler preschooler adolescent " +
        "teenager mother maternal fetal fetus pregnant pregnancy prenatal perinatal antepartum intrapartum postpartum " +
        "gestation gestational trimester preterm labor birth childbirth cesarean placenta placental uterus " +
        "uterine fundus fundal preeclampsia eclampsia amniotic oxytocin breastfeeding"
).toSet()

// "A 6-year-old", "a 4-month-old": anyone up to 17 years.
private val CHILD_AGE = Regex("""\b(\d{1,2}[- ](day|week|month)s?|([1-9]|1[0-7])[- ]years?)[- ]old\b""", RegexOption.IGNORE_CASE)

/** Whether [text] gives a child's age, which its terms leave out. */
internal fun givesChildAge(text: String): Boolean = CHILD_AGE.containsMatchIn(text)

/**
 * BM25 over the sections, with the title and the chapter they are in counting for more than the body.
 * [eachTerm] says which words of a text are counted, and in what form.
 */
internal class TextbookIndex(
    titles: List<String>,
    parts: List<String>,
    bodies: Sequence<String>,
    eachTerm: (CharSequence, (String) -> Unit) -> Unit = ::forEachTerm
) {
    private class Postings(val docs: IntArray, val counts: IntArray)

    private val size = titles.size
    private val lengths = IntArray(size)
    private val postings: Map<String, Postings>
    private val averageLength: Double
    private val titleTerms = titles.map { termsOf(it.substringAfter(' ')) }
    private val maternalChild = parts.map { it in MATERNAL_CHILD_PARTS }

    init {
        val building = HashMap<String, MutableList<Pair<Int, Int>>>()
        bodies.forEachIndexed { doc, body ->
            val counts = HashMap<String, Int>()
            eachTerm(body) {
                counts.merge(it, 1, Int::plus)
                lengths[doc]++
            }
            // One Int holds the three counts: body, then title, then part.
            eachTerm(titles[doc].dropWhile { it != ' ' }) { counts.merge(it, IN_TITLE, Int::plus) }
            eachTerm(parts[doc]) { counts.merge(it, IN_PART, Int::plus) }
            counts.forEach { (term, count) -> building.getOrPut(term) { mutableListOf() }.add(doc to count) }
        }
        postings = building.mapValues { (_, list) ->
            Postings(IntArray(list.size) { list[it].first }, IntArray(list.size) { list[it].second })
        }
        averageLength = lengths.average()
    }

    fun idf(term: String): Double {
        val found = postings[term]?.docs?.size ?: 0
        return ln(1 + (size - found + 0.5) / (found + 0.5))
    }

    /** Less than 1 for a maternal or child section when [asked] is about neither: it is likelier about an adult. */
    fun populationWeight(doc: Int, asked: Set<String>): Double =
        if (maternalChild[doc] && asked.none { it in MATERNAL_CHILD_TERMS }) OTHER_POPULATION else 1.0

    private fun countsIn(term: String, doc: Int): Int {
        val list = postings[term] ?: return 0
        val at = list.docs.binarySearch(doc)
        return if (at < 0) 0 else list.counts[at]
    }

    private fun score(term: QueryTerm, idf: Double, doc: Int, counts: Int): Double {
        val frequency = body(counts) + TITLE_WEIGHT * title(counts) + PART_WEIGHT * part(counts)
        val norm = K1 * (1 - B + B * lengths[doc] / averageLength)
        return term.boost * idf * frequency * (K1 + 1) / (frequency + norm)
    }

    /** How well each of [docs] matches, without asking whether it covers the subject. */
    fun scores(query: List<QueryTerm>, docs: List<Int>): List<Double> = docs.map { doc ->
        query.sumOf {
            val counts = countsIn(it.term, doc)
            if (counts == 0) 0.0 else score(it, idf(it.term), doc, counts)
        }
    }

    /**
     * The sections that are really about what [query] asks, best first. A high score is not enough: one
     * rare word, mentioned once, can give it. So the words that say most about the subject are picked
     * out, and a section counts only if it treats enough of them at some length. [aboutChild] says the text gives a child's age.
     */
    fun search(query: List<QueryTerm>, limit: Int, aboutChild: Boolean = false): List<Int> {
        val short = query.size <= SHORT_QUERY
        // Capped, so that one odd word in the story of a long question cannot outweigh its subject; a
        // word the question comes back to is likely the subject.
        fun weight(term: QueryTerm) =
            term.boost * minOf(idf(term.term), MAX_IDF) * (if (short) 1.0 else 1.0 + term.count - 1)
        // In a long question a word the books never use, said once, is usually part of the story.
        val subject = query.filter { short || it.count > 1 || it.term in postings }
            .sortedByDescending(::weight)
            .take(SUBJECT_TERMS)
        if (subject.isEmpty()) return emptyList()
        val weights = subject.map(::weight)
        val total = weights.sum()

        val scores = DoubleArray(size)
        for (term in query) {
            val list = postings[term.term] ?: continue
            val idf = idf(term.term)
            for (i in list.docs.indices) scores[list.docs[i]] += score(term, idf, list.docs[i], list.counts[i])
        }

        // A section whose whole title is asked about is likelier the subject than one that only treats it.
        val asked = query.mapTo(HashSet()) { it.term }
        fun named(doc: Int) = titleTerms[doc].let { it.isNotEmpty() && asked.containsAll(it) }

        val ranked = (0 until size).filter { scores[it] > 0 }.mapNotNull { doc ->
            val evidence = subject.map { evidence(countsIn(it.term, doc), lengths[doc], if (short) SHORT_REPEATS else REPEATS) }
            val covered = subject.indices.sumOf { weights[it] * evidence[it] } / total
            val enough = if (short) {
                // The most telling word must be treated at length, and no word may be missing.
                evidence[0] == 1.0 && evidence.all { it > 0 } && covered >= SHORT_COVERAGE
            } else {
                evidence.count { it == 1.0 } >= LONG_SUBSTANTIVE && covered >= LONG_COVERAGE
            }
            val leaning = (if (aboutChild) 1.0 else populationWeight(doc, asked)) * if (named(doc)) NAMED_TITLE else 1.0
            if (enough) doc to scores[doc] * covered * covered * leaning else null
        }.sortedByDescending { it.second }

        val best = ranked.firstOrNull()?.second ?: return emptyList()
        return ranked.takeWhile { it.second >= best * NEAR_BEST }.take(limit).map { it.first }
    }

    /** 1 for a section that is about the word, less for one that only mentions it. */
    private fun evidence(counts: Int, length: Int, repeats: Int): Double = when {
        counts == 0 -> 0.0
        title(counts) > 0 || part(counts) > 0 -> 1.0
        body(counts) >= repeats && body(counts) * 1000 >= length * PER_THOUSAND_WORDS -> 1.0
        else -> MENTION
    }

    private fun body(counts: Int) = counts and 0xFFFF
    private fun title(counts: Int) = counts shr 16 and 0xFF
    private fun part(counts: Int) = counts shr 24

    private companion object {
        const val IN_TITLE = 1 shl 16
        const val IN_PART = 1 shl 24
        const val TITLE_WEIGHT = 8
        const val PART_WEIGHT = 3
        const val K1 = 1.2
        const val B = 0.75

        const val SHORT_QUERY = 4
        const val SUBJECT_TERMS = 7
        const val LONG_SUBSTANTIVE = 2
        const val MAX_IDF = 4.0
        const val SHORT_COVERAGE = 0.65
        const val LONG_COVERAGE = 0.45
        // With little else to go on, a passing example must not count.
        const val SHORT_REPEATS = 5
        const val REPEATS = 3
        const val PER_THOUSAND_WORDS = 1.0
        const val MENTION = 0.35
        const val NEAR_BEST = 0.45
        const val NAMED_TITLE = 1.4
        const val OTHER_POPULATION = 0.7
    }
}
