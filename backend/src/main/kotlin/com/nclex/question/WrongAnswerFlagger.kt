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
        flaggedQuestionRepository.save(
            FlaggedQuestion(
                userId = userId,
                topic = question.topic,
                question = buildMap {
                    put("stem", question.stem)
                    put("options", question.options)
                    put("rationale", question.rationale)
                    put("type", question.questionType)
                    put("difficulty", question.difficulty)
                    // Dosage questions can't be shown or scored in review without it.
                    question.correctAnswer["calculation"]?.let { put("calculation", it) }
                },
                category = FlagCategory.WRONG,
                questionId = question.id
            )
        )
    }
}
