package com.nclex.voice

import com.nclex.textbook.TextbookChapter
import java.net.URLEncoder

enum class SuggestionKind { PRACTICE, VIDEO, CHAPTER }

data class Suggestion(
    val kind: SuggestionKind,
    val title: String,
    val detail: String,
    val url: String,
    /** Set for [SuggestionKind.CHAPTER] only. */
    val chapter: TextbookChapter? = null
)

/** Claude's reply with its tags taken off. [text] is all that is shown or spoken. */
data class VoiceReply(val text: String, val sourceIds: List<String>, val suggestions: List<Suggestion>)

val VIDEO_CHANNELS = listOf("RegisteredNurseRN", "SimpleNursing", "Level Up RN", "Ninja Nerd Nursing")

private const val MAX_SUGGESTIONS = 3
private const val MAX_QUERY = 80

// A tag with the space before it. It cannot contain "[[", so an unclosed one can't swallow the text up to a later tag.
private val TAG = Regex("""[ \t]*\[\[((?:(?!\[\[).)*?)]]""", RegexOption.DOT_MATCHES_ALL)

// Left unclosed, or closed with one bracket. Stops at the line's end, so the rest of the answer survives.
private val BROKEN_TAG = Regex("""[ \t]*\[\[[^\]\n]*]?""")

private val WHITESPACE = Regex("""\s+""")
private val CONTROL = Regex("""[\p{Cc}\p{Cf}]""")

/**
 * Parses the tags off a reply. Only the ids, channels and categories the server knows are kept,
 * and every URL is built here: Claude never supplies one.
 */
fun parseVoiceReply(
    raw: String,
    sourceIds: Set<String>,
    chapters: Map<String, TextbookChapter> = emptyMap(),
    practiceDetail: (String) -> String
): VoiceReply {
    val sources = mutableListOf<String>()
    val suggestions = mutableListOf<Suggestion>()
    var text = raw
    // Until none are left, so that a tag around a tag goes too
    while (TAG.containsMatchIn(text)) {
        text = TAG.replace(text) { match ->
            val name = match.groupValues[1].substringBefore(':').trim()
            val value = match.groupValues[1].substringAfter(':', "").trim()
            when (name) {
                "source" -> sources.addAll(value.split(',').map { it.trim() }.filter { it in sourceIds })
                "practice" -> if (value in PRACTICE_CATEGORIES) {
                    suggestions.add(practice(value, practiceDetail(value)))
                }
                "video" -> video(value)?.let(suggestions::add)
                "read" -> value.split(',').mapNotNull { chapters[it.trim()] }.forEach { suggestions.add(read(it)) }
            }
            ""
        }
    }
    text = text.replace(BROKEN_TAG, "")

    return VoiceReply(text.trim(), sources.distinct(), suggestions.distinctBy { it.url }.take(MAX_SUGGESTIONS))
}

private fun practice(category: String, detail: String) = Suggestion(
    SuggestionKind.PRACTICE, "Practice $category", detail, "/?topic=${encode(category)}"
)

private fun read(chapter: TextbookChapter) = Suggestion(
    SuggestionKind.CHAPTER, "Read: ${chapter.title}", "OpenRN ${chapter.bookTitle}",
    // The address the frontend's chapterUrl builds
    "/library?book=${encode(chapter.bookKey)}&chapter=${encode(chapter.href)}",
    chapter
)

private fun video(value: String): Suggestion? {
    val channel = value.substringBefore('|').trim()
    if (channel !in VIDEO_CHANNELS) return null
    val query = value.substringAfter('|', "")
        .replace(WHITESPACE, " ").replace(CONTROL, "").replace(WHITESPACE, " ").trim()
        .take(MAX_QUERY)
        // Not half of an emoji
        .let { if (it.lastOrNull()?.isHighSurrogate() == true) it.dropLast(1) else it }
        .trim()
    if (query.isEmpty()) return null

    val search = "$channel $query NCLEX"
    return Suggestion(
        SuggestionKind.VIDEO, "Video: $query", "Search \"$search\" on YouTube",
        "https://www.youtube.com/results?search_query=${encode(search)}"
    )
}

private fun encode(value: String): String = URLEncoder.encode(value, Charsets.UTF_8)
