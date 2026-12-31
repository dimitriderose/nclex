package com.nclex.textbook

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.fasterxml.jackson.module.kotlin.readValue
import com.nclex.question.subtopicKey
import com.nclex.stats.practiceTopicName
import org.springframework.stereotype.Service
import java.util.zip.GZIPInputStream
import kotlin.math.ln
import kotlin.random.Random

data class TextbookChapter(val bookKey: String, val bookTitle: String, val title: String, val href: String)

/** A section a search found: [matches] are the words of [snippet] to mark, as written there. */
data class TextbookSearchResult(
    val bookKey: String,
    val bookTitle: String,
    val title: String,
    val href: String,
    val snippet: String,
    val matches: List<String>
)

/** What a search found. [correctedTo] is the query searched for instead, for want of the words [notFound]. */
data class TextbookSearch(
    val results: List<TextbookSearchResult>,
    val correctedTo: String? = null,
    val notFound: List<String> = emptyList()
)

data class TextbookPassage(val chapter: TextbookChapter, val text: String)

/** How a question's source line names a section; [TextbookService.findCited] reads it back. */
val TextbookChapter.citation: String get() = "OpenRN $bookTitle, $title"

/** A passage as it goes into a prompt. */
fun TextbookPassage.asSource(note: String = "") = "[Source: ${chapter.citation}]$note $text"

internal data class ChapterRow(
    val book: String,
    val href: String,
    val title: String,
    val part: String,
    val kind: String,
    val text: String
)

internal data class TopicRefs(val overview: List<String>, val subtopics: Map<String, List<String>>)

private val BOOK_TITLES = mapOf(
    "pharmacology" to "Nursing Pharmacology 3e",
    "fundamentals" to "Nursing Fundamentals 2e",
    "skills" to "Nursing Skills 2e",
    "mentalhealth" to "Nursing: Mental Health and Community Concepts 2e",
    "management" to "Nursing Management and Professional Concepts 2e",
    "advancedskills" to "Nursing Advanced Skills 2e",
    "healthalterations" to "Health Alterations",
    "healthpromotion" to "Nursing Health Promotion"
)

// What the replaced editions were called in the source lines of stored questions.
private val FORMER_TITLES = mapOf(
    "pharmacology" to "Nursing Pharmacology",
    "advancedskills" to "Nursing Advanced Skills"
)

// Everyday phrases, so a source line names these books only as a citation writes them.
private val PLAIN_TITLES = setOf("healthalterations", "healthpromotion")

// Sections of the replaced editions that are now numbered or worded differently, old to new. One with no
// counterpart is left out, so the usual search answers for it.
private val RENAMED_SECTIONS = mapOf(
    "pharmacology" to mapOf(
        "1.8 Medication Types" to "1.8 Types of Medications",
        "3.2 Antimicrobial Basics" to "3.2 Basic Concepts of Antimicrobial Therapy",
        "3.3 Administration Considerations" to "3.3 Antimicrobial Administration Considerations",
        "3.4 Nursing Process" to "3.4 Applying the Nursing Process to Administering Antimicrobials",
        "3.5 Penicillins" to "3.5 Penicillin",
        "3.18 Antihelmintic" to "3.18 Antihelmintics",
        "4.2 Autonomic Nervous System Basics" to "4.2 Basic Concepts of the Autonomic Nervous System",
        "4.3 Using the Nursing Process with ANS Medications" to "4.3 Applying the Nursing Process to ANS Medications",
        "4.4 ANS Medication Classes and Nursing Considerations" to "4.4 ANS Medication Classes",
        "4.10 Alpha-2 Agonist" to "4.10 Alpha-2 Agonists",
        "4.15 Alpha and Beta Receptor Agonists (Catecholamines)" to
            "4.15 Alpha- and Beta-Receptor Agonists (Catecholamines)",
        "5.2 Respiratory Basics" to "5.2 Basic Concepts of the Respiratory System",
        "5.3 Diseases of the Respiratory System" to "5.3 Common Respiratory Disorders",
        "5.4 Nursing Process Considerations" to "5.4 Applying the Nursing Process to Administering Respiratory Medications",
        "5.10 Beta-2 Agonist" to "5.10 Beta-2 Agonists",
        "5.12 Corticosteriods" to "5.12 Corticosteroids",
        "6.2 Review of Basic Concepts" to "6.2 Basic Concepts of the Cardiovascular and Renal Systems",
        "6.3 Common Cardiac Disorders" to "6.3 Common Cardiovascular Disorders",
        "6.4 Nursing Process Related to Cardiovascular and Renal Medications" to
            "6.4 Applying the Nursing Process to Administering Cardiovascular and Renal Medications",
        "7.2 Basics: Gastrointestinal System Review" to "7.2 Basic Concepts of the Gastrointestinal System",
        "7.3 Anti-Ulcer Medications" to "7.3 Antiulcer Medications",
        "8.2 Review of Basic Concepts of the Central Nervous System" to
            "8.2 Basic Concepts of the Central Nervous System",
        "8.4 Nursing Process: CNS Medications" to "8.4 Applying the Nursing Process to Administering CNS Medications",
        "8.8 Antimania" to "8.8 Antimanias",
        "8.11 Antiparkinson Medications" to "8.11 Anti-Parkinson's Medications",
        "9.2 Endocrine System Basics" to "9.2 Basic Concepts of the Endocrine System",
        "9.3 Corticosteriods" to "9.3 Corticosteroids",
        "10.2 Review of Basic Concepts" to "10.2 Basic Concepts of Analgesics and the Musculoskeletal System",
        "10.3 Conditions and Diseases" to "10.3 Acute Pain, Chronic Pain, and Musculoskeletal Disorders",
        "10.4 Nursing Process for Analgesics and Musculoskeletal Medications" to
            "10.4 Applying the Nursing Process to Pain Management",
        "10.6 Non-Opioid Analgesics" to "10.6 Nonopioid Analgesics",
        "10.9 Antigout" to "10.9 Antigout Medications",
        "10.10 Anesthetics" to "10.11 Anesthetics"
    ),
    "advancedskills" to mapOf(
        "1.2 Basic Concepts of Venipuncture and Intravenous Therapy" to "1.2 Basic Concepts",
        "1.5 Checklist: Perform IV Insertion & IV Removal" to "1.5 Checklist: Perform IV Insertion and IV Removal",
        "1.7 Specialized Infusions" to "1.6 Specialized Infusions",
        "2.2 Basic Concepts of IV Push Medication" to "2.2 Basic Concepts"
    )
)

// Words to look for in a section, by subtopicKey, where a sub-topic's own name would find the wrong part:
// "Non-Insulin Diabetes Drugs" found the parts on insulin. They are for a drug that the section doesn't
// name, such as semaglutide; one that it names is looked for by its name alone.
private val BOOK_WORDS = mapOf("non insulin diabetes drugs" to "GLP-1 receptor agonists, SGLT-2 inhibitors")

// A heading word counts for this much more than a word of the student's question.
private const val SUBTOPIC_BOOST = 2.5
private const val MIN_SCENARIO_CHARS = 500
private const val MAX_HEADING_CHARS = 70

// The sections of Nursing Skills' math chapter that work a calculation through. The others are on
// rounding, military time, unit tables and the like.
private val CALCULATION_REFS = listOf(6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17).map { "skills 5.$it" }

/** Finds the parts of the bundled textbooks that cover a question or sub-topic. */
@Service
class TextbookService {
    private class Section(val chapter: TextbookChapter, val part: String, text: String) {
        // UTF-8 takes half the memory of a String here, and only the few sections quoted are decoded.
        private val bytes = text.toByteArray()
        val text: String get() = String(bytes)
    }

    private val sections: List<Section>
    private val scenarios: List<Section>
    private val index: TextbookIndex
    private val overviews: Map<String, List<Int>>
    private val subtopics: Map<String, Map<String, List<Int>>>
    private val subtopicNames: Map<String, List<String>>
    private val calculations: List<Int>
    private val renamed: Map<String, TextbookChapter>
    internal val chapters: List<TextbookChapter> get() = sections.map { it.chapter }

    init {
        val mapper = jacksonObjectMapper()
        val rows = GZIPInputStream(resource("chapters.jsonl.gz")).bufferedReader().useLines { lines ->
            lines.map { mapper.readValue<ChapterRow>(it) }.toList()
        }
        fun section(row: ChapterRow) = Section(
            TextbookChapter(row.book, BOOK_TITLES.getValue(row.book), row.title, row.href), row.part, row.text
        )
        val teaching = rows.filter { it.kind == "section" }
        sections = teaching.map(::section)
        scenarios = rows.filter { it.kind == "scenario" }.map(::section)
        index = TextbookIndex(teaching.map { it.title }, teaching.map { it.part }, teaching.asSequence().map { it.text })

        val byRef = sections.indices.associateBy {
            val chapter = sections[it].chapter
            "${chapter.bookKey} ${chapter.title.substringBefore(' ')}"
        }
        val topics: Map<String, TopicRefs> = mapper.readValue(resource("topics.json"))
        fun resolve(refs: List<String>) = refs.map {
            checkNotNull(byRef[it]) { "textbook/topics.json refers to \"$it\", which is not a section of the books" }
        }
        overviews = topics.mapValues { resolve(it.value.overview) }
        subtopics = topics.mapValues { (_, refs) ->
            refs.subtopics.entries.associate { subtopicKey(it.key) to resolve(it.value) }
        }
        subtopicNames = topics.mapValues { (_, refs) -> refs.subtopics.filterValues { it.isNotEmpty() }.keys.toList() }
        calculations = CALCULATION_REFS.map(byRef::getValue)
        val byName = sections.associate { "${it.chapter.bookKey} ${it.chapter.title}" to it.chapter }
        renamed = RENAMED_SECTIONS.flatMap { (book, titles) ->
            titles.map { (old, new) ->
                val chapter = checkNotNull(byName["$book $new"]) { "\"$new\" is not a section of $book" }
                "${FORMER_TITLES.getValue(book)}, $old" to chapter
            }
        }.toMap()
    }

    // Holds every word, which only the search box needs, so it is built on the first search.
    private val words: TextbookWords by lazy {
        TextbookWords(sections.map { it.chapter.title }, sections.map { it.part }, sections.asSequence().map { it.text })
    }

    fun findChapters(text: String = "", topic: String? = null, subtopic: String? = null, limit: Int = 3): List<TextbookChapter> =
        find(text, topic, subtopic, limit).map { sections[it].chapter }

    /**
     * The sections that have every word of [query], for a student typing into a search box. Unlike
     * [findChapters] a passing mention is enough. Those with the words as typed come first, and among
     * them those with the words in their title.
     *
     * If the books lack a word, the closest spelling in them is searched for, and the answer says so.
     */
    fun search(query: String, limit: Int = 20): TextbookSearch {
        var sought = words.parse(query)
        var found = words.find(sought)
        var correction: Correction? = null
        if (found.isEmpty()) {
            correction = words.correct(query) ?: return TextbookSearch(emptyList())
            sought = words.parse(correction.query)
            found = words.find(sought)
            if (found.isEmpty()) return TextbookSearch(emptyList())
        }
        // Words like "of" are in too many places to order by or to mark.
        val telling = sought.filter { it.telling }.ifEmpty { sought }
        val results = words.rank(found, telling).take(limit).map {
            val section = sections[it]
            val (snippet, matches) = snippet(section.text, words.keysIn(it, telling))
            with(section.chapter) { TextbookSearchResult(bookKey, bookTitle, title, href, snippet, matches) }
        }
        return TextbookSearch(results, correction?.query, correction?.replaced.orEmpty())
    }

    fun findPassages(
        text: String = "",
        topic: String? = null,
        subtopic: String? = null,
        limit: Int = 3,
        maxChars: Int = 1500
    ): List<TextbookPassage> {
        val bookWords = subtopic?.let { BOOK_WORDS[subtopicKey(it)] }
        val query = if (bookWords == null) query(text, subtopic) else query(text, null)
        return find(text, topic, subtopic, limit).map {
            val section = sections[it]
            val wanted = if (bookWords == null || namesAny(section, query)) query else query(bookWords, null)
            TextbookPassage(section.chapter, passage(section, wanted, maxChars, varied = text.isBlank()))
        }
    }

    /** A client scenario or exercise from the chapter that [chapter] is in. */
    fun scenarioFor(chapter: TextbookChapter, maxChars: Int = 1500): TextbookPassage? {
        val section = sections.firstOrNull { it.chapter == chapter } ?: return null
        val scenario = scenarios
            .filter { it.chapter.bookKey == chapter.bookKey && it.part == section.part && it.text.length >= MIN_SCENARIO_CHARS }
            .randomOrNull() ?: return null
        // From the start, where the client is introduced.
        return TextbookPassage(scenario.chapter, window(scenario.text.split('\n'), 0, maxChars))
    }

    /** The start of a random section that works a dosage calculation through. */
    fun calculationExample(maxChars: Int = 1500): TextbookPassage {
        val section = sections[calculations.random()]
        return TextbookPassage(section.chapter, window(section.text.split('\n'), 0, maxChars))
    }

    /** The sub-topics of a category that the books cover. */
    fun subtopics(topic: String): List<String> = subtopicNames[practiceTopicName(topic)].orEmpty()

    fun overview(topic: String): List<TextbookChapter> =
        overviews[practiceTopicName(topic)].orEmpty().map { sections[it].chapter }

    /** The section a question's source line names by book and section title, in this edition or the one before. */
    fun findCited(source: String): TextbookChapter? = sections.asSequence()
        .map { it.chapter }
        .filter { namesBook(source, it) && names(source, it.title) }
        .maxByOrNull { it.title.length }
        ?: renamed.entries.firstOrNull { names(source, it.key) }?.value

    private fun namesBook(source: String, chapter: TextbookChapter): Boolean {
        val title = FORMER_TITLES[chapter.bookKey] ?: chapter.bookTitle
        return source.contains(if (chapter.bookKey in PLAIN_TITLES) "OpenRN $title, " else title)
    }

    // "6.1 Introduction" must not be found inside "16.1 Introduction".
    private fun names(source: String, title: String): Boolean {
        val at = source.indexOf(title)
        return at >= 0 && source.getOrNull(at - 1)?.isDigit() != true &&
            source.getOrNull(at + title.length)?.isLetterOrDigit() != true
    }

    private fun find(text: String, topic: String?, subtopic: String?, limit: Int): List<Int> {
        if (limit <= 0) return emptyList()
        val mapped = subtopic?.let { mapped(topic, it) }
        if (mapped != null) return bestFirst(mapped, text).take(limit)
        val query = query(text, subtopic)
        if (query.isEmpty()) {
            return if (text.isBlank() && subtopic.isNullOrBlank() && topic != null) {
                overviews[practiceTopicName(topic)].orEmpty().take(limit)
            } else emptyList()
        }
        return index.search(query, limit, givesChildAge(text))
    }

    private fun mapped(topic: String?, subtopic: String): List<Int>? {
        val key = subtopicKey(subtopic)
        val category = topic?.let { subtopics[practiceTopicName(it)] }
        return if (category != null) category[key] else subtopics.values.firstNotNullOfOrNull { it[key] }
    }

    private fun bestFirst(refs: List<Int>, text: String): List<Int> {
        if (refs.size < 2 || text.isBlank()) return refs
        val scores = index.scores(query(text, null), refs)
        val best = scores.indices.maxBy { scores[it] }
        // The map's order stands unless the text clearly points elsewhere.
        return if (scores[best] > scores[0] * 1.1) listOf(refs[best]) + (refs - refs[best]) else refs
    }

    private fun query(text: String, subtopic: String?): List<QueryTerm> {
        val inSubtopic = termsOf(subtopic.orEmpty()).toSet()
        val counts = (termsOf(subtopic.orEmpty()) + termsOf(text)).groupingBy { it }.eachCount()
        return counts.map { (term, count) ->
            val repeats = 1 + ln(count.toDouble())
            QueryTerm(term, if (term in inSubtopic) SUBTOPIC_BOOST * repeats else repeats, count)
        }
    }

    private fun namesAny(section: Section, query: List<QueryTerm>): Boolean {
        val terms = termsOf(section.text).toSet()
        return query.any { it.term in terms }
    }

    private fun passage(section: Section, query: List<QueryTerm>, maxChars: Int, varied: Boolean): String {
        val paragraphs = section.text.split('\n')
        // Words of the title are all over the section, so they can't tell one part of it from another.
        val ofTitle = termsOf(section.chapter.title).toSet()
        val wanted = query.filter { it.term !in ofTitle }.associate { it.term to it.boost * index.idf(it.term) }
        if (wanted.isNotEmpty()) {
            val terms = paragraphs.map { paragraph -> termsOf(paragraph).filter { it in wanted } }
            val best = paragraphs.indices.maxBy { start ->
                val counts = HashMap<String, Int>()
                for (i in start until end(paragraphs, start, maxChars)) {
                    terms[i].forEach { counts.merge(it, 1, Int::plus) }
                }
                // Several different words beat one word many times.
                val score = counts.entries.sumOf { wanted.getValue(it.key) * it.value / (it.value + 1.0) }
                if (isHeading(paragraphs[start])) score * 1.15 else score
            }
            if (terms.subList(best, end(paragraphs, best, maxChars)).any { it.isNotEmpty() }) {
                return window(paragraphs, best, maxChars)
            }
        }
        // Repeated questions on a sub-topic draw on different parts; someone who asked gets the section's start.
        return window(paragraphs, if (varied) randomStart(paragraphs, maxChars) else 0, maxChars)
    }

    private fun randomStart(paragraphs: List<String>, maxChars: Int): Int {
        // Leaves out starts so near the end that little would be quoted.
        var left = 0
        var last = paragraphs.lastIndex
        while (last > 0 && left + paragraphs[last].length < maxChars / 2) left += paragraphs[last--].length + 1
        val starts = (0..last).toList()
        return starts.filter { isHeading(paragraphs[it]) }.ifEmpty { starts }.random(Random)
    }

    private fun isHeading(line: String) =
        line.length <= MAX_HEADING_CHARS && '|' !in line && line.lastOrNull() !in listOf('.', ':', '?', '!', ',', ';')

    /** The end, exclusive, of the whole paragraphs from [start] that fit; at least one. */
    private fun end(paragraphs: List<String>, start: Int, maxChars: Int): Int {
        var length = paragraphs[start].length
        var end = start + 1
        while (end < paragraphs.size && length + 1 + paragraphs[end].length <= maxChars) {
            length += 1 + paragraphs[end++].length
        }
        return end
    }

    private fun window(paragraphs: List<String>, start: Int, maxChars: Int): String {
        var last = end(paragraphs, start, maxChars)
        // A heading with nothing under it teaches nothing.
        while (last - 1 > start && isHeading(paragraphs[last - 1])) last--
        val text = paragraphs.subList(start, last).joinToString("\n")
        // A heading followed by a paragraph too long to fit: quote into that paragraph.
        val whole = if (isHeading(text) && start + 1 < paragraphs.size) "$text\n${paragraphs[start + 1]}" else text
        if (whole.length <= maxChars) return whole
        val cut = whole.take(maxChars)
        val sentence = maxOf(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "))
        return if (sentence > 0) cut.take(sentence + 1) else cut.substringBeforeLast(' ')
    }

    private fun resource(name: String) =
        checkNotNull(javaClass.getResourceAsStream("/textbook/$name")) { "textbook/$name is missing" }
}
