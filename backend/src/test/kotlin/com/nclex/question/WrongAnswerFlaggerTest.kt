package com.nclex.question

import com.nclex.model.FlaggedQuestion
import com.nclex.model.GeneratedQuestion
import com.nclex.repository.FlaggedQuestionRepository
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import java.util.UUID

class WrongAnswerFlaggerTest {

    private val repository: FlaggedQuestionRepository = mockk()
    private val flagger = WrongAnswerFlagger(repository)
    private val userId = UUID.randomUUID()

    private val question = GeneratedQuestion(
        topic = "Pharmacological Therapies",
        subtopic = "Anticoagulants",
        questionType = "mc",
        difficulty = "medium",
        ncjmmStep = "take_action",
        stem = "s",
        rationale = "r",
        source = "FDA label: warfarin",
        contentHash = "h"
    )

    private fun flagged(question: GeneratedQuestion): Map<String, Any> {
        val saved = slot<FlaggedQuestion>()
        every { repository.existsByUserIdAndQuestionIdAndCategory(any(), any(), any()) } returns false
        every { repository.save(capture(saved)) } answers { firstArg() }
        flagger.flag(userId, question)
        return saved.captured.question
    }

    @Test
    fun `the flag keeps what the review card shows`() {
        assertThat(flagged(question))
            .containsEntry("ncjmmStep", "take_action")
            .containsEntry("ncjmmValidated", true)
            .containsEntry("subtopic", "Anticoagulants")
            .containsEntry("source", "FDA label: warfarin")
            .containsEntry("sourceKey", "Pharmacological Therapies")
    }

    @Test
    fun `what the question lacks is left out`() {
        assertThat(flagged(question.copy(ncjmmStep = null, subtopic = null, source = null)))
            .containsOnlyKeys("stem", "options", "rationale", "type", "difficulty")
    }
}
