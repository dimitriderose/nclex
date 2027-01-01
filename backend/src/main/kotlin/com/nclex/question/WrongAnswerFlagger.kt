package com.nclex.question

import com.nclex.model.FlagCategory
import com.nclex.model.FlaggedQuestion
import com.nclex.model.GeneratedQuestion
import com.nclex.repository.FlaggedQuestionRepository
import org.springframework.stereotype.Component
import java.util.UUID

/** Puts a missed bank question into the student's review queue. */
@Component
class WrongAnswerFlagger(
    private val flaggedQuestionRepository: FlaggedQuestionRepository
) {
    /** One flag per user and question: missing it again adds nothing. */
    fun flag(userId: UUID, question: GeneratedQuestion) {
        if (flaggedQuestionRepository.existsByUserIdAndQuestionIdAndCategory(userId, question.id, FlagCategory.WRONG)) {
            return
        }
        flaggedQuestionRepository.save(wrongFlag(userId, question))
    }

    /** [flag] for many at once, with one query for those already flagged. */
    fun flagAll(userId: UUID, questions: List<GeneratedQuestion>) {
        if (questions.isEmpty()) return
        val flagged = flaggedQuestionRepository
            .findFlaggedQuestionIds(userId, FlagCategory.WRONG, questions.map { it.id })
            .toSet()
        flaggedQuestionRepository.saveAll(questions.filterNot { it.id in flagged }.map { wrongFlag(userId, it) })
    }

    private fun wrongFlag(userId: UUID, question: GeneratedQuestion) = FlaggedQuestion(
        userId = userId,
        topic = question.topic,
        question = reviewCopy(question) + listOfNotNull(question.subtopic?.let { "subtopic" to it }),
        category = FlagCategory.WRONG,
        questionId = question.id
    )
}
