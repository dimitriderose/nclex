package com.nclex.voice

import com.nclex.textbook.TextbookChapter
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

class VoiceReplyTest {

    private fun parse(raw: String) = parseVoiceReply(raw, setOf("S1", "S2")) { "detail for $it" }

    @Test
    fun `plain replies are left alone, apart from outer space`() {
        val reply = parse("  Check the pulse [first].\nThen chart it. \n")

        assertThat(reply.text).isEqualTo("Check the pulse [first].\nThen chart it.")
        assertThat(reply.sourceIds).isEmpty()
        assertThat(reply.suggestions).isEmpty()
    }

    @Test
    fun `source ids are kept only if supplied`() {
        val reply = parse("Yes [[source:S2]]. [[source:S1, S7]] [[source:S2]]")

        assertThat(reply.text).isEqualTo("Yes.")
        assertThat(reply.sourceIds).containsExactly("S2", "S1")
    }

    @Test
    fun `server builds the practice and video links`() {
        val reply = parse(
            "Go. [[practice:Safety and Infection Control]] [[video:Level Up RN|  isolation \n precautions\u0007 & PPE ]]"
        )

        assertThat(reply.suggestions).containsExactly(
            Suggestion(
                SuggestionKind.PRACTICE, "Practice Safety and Infection Control",
                "detail for Safety and Infection Control", "/?topic=Safety+and+Infection+Control"
            ),
            Suggestion(
                SuggestionKind.VIDEO, "Video: isolation precautions & PPE",
                "Search \"Level Up RN isolation precautions & PPE NCLEX\" on YouTube",
                "https://www.youtube.com/results?search_query=Level+Up+RN+isolation+precautions+%26+PPE+NCLEX"
            )
        )
    }

    @Test
    fun `read tags open only the chapters offered`() {
        val chapter = TextbookChapter("skills", "Nursing Skills 2e", "4.5 Hand Hygiene", "hands.xhtml")
        val reply = parseVoiceReply(
            "Read it. [[read:C1, C1]] [[read:C2]] [[read:https://evil.example]]", emptySet(), mapOf("C1" to chapter)
        ) { "" }

        assertThat(reply.text).isEqualTo("Read it.")
        assertThat(reply.suggestions).containsExactly(
            Suggestion(
                SuggestionKind.CHAPTER, "Read: 4.5 Hand Hygiene", "OpenRN Nursing Skills 2e",
                "/library?book=skills&chapter=hands.xhtml", chapter
            )
        )
    }

    @Test
    fun `unknown categories, channels, tags and empty queries are dropped`() {
        val reply = parse(
            "Hi [[practice:Cardiac]] [[practice:management of care]] [[video:Khan Academy|heart]] " +
                "[[video:SimpleNursing|  ]] [[video:SimpleNursing]] [[url:https://evil.example]] [[]] [[nonsense]]"
        )

        assertThat(reply.text).isEqualTo("Hi")
        assertThat(reply.suggestions).isEmpty()
    }

    @Test
    fun `a long query is cut to 80 characters`() {
        val suggestion = parse("Hi [[video:SimpleNursing|${"x".repeat(200)}]]").suggestions.single()

        assertThat(suggestion.title).isEqualTo("Video: " + "x".repeat(80))
    }

    @Test
    fun `at most three suggestions, without duplicates`() {
        val reply = parse(
            "Hi [[practice:Management of Care]][[practice:Management of Care]]" +
                "[[video:SimpleNursing|a]][[video:RegisteredNurseRN|b]][[video:Ninja Nerd Nursing|c]]"
        )

        assertThat(reply.suggestions.map { it.title })
            .containsExactly("Practice Management of Care", "Video: a", "Video: b")
    }

    @Test
    fun `malformed, nested and unclosed tags are stripped`() {
        mapOf(
            "Done. [[video:SimpleNursing|hear" to "Done.",
            "Done. [[" to "Done.",
            "Done. [[source:S1] Then more." to "Done. Then more.",
            "A [[source:S1 B [[source:S2]] C" to "A",
            "Done. [[a [[b]] c]]" to "Done.",
            "Done. [[source:\nS1]]" to "Done.",
            "Hold it. [[source:S1\nAlso check potassium." to "Hold it.\nAlso check potassium.",
            "[[source:S1]]" to ""
        ).forEach { (raw, shown) ->
            assertThat(parse(raw).text).describedAs(raw).isEqualTo(shown)
        }
    }
}
