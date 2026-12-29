-- Flags a student puts on a question card (PRD 5.7.3). "Review later" is the existing REVIEW.
ALTER TABLE flagged_questions DROP CONSTRAINT flagged_questions_category_check;
ALTER TABLE flagged_questions ADD CONSTRAINT flagged_questions_category_check
    CHECK (category IN ('REVIEW', 'WRONG', 'BOOKMARK', 'HARD', 'FLASHCARD', 'GUESSED', 'CONFUSED'));

-- One such flag per student per question. Rows with a null question_id never conflict.
CREATE UNIQUE INDEX uq_flagged_questions_student_flag
    ON flagged_questions (user_id, question_id) WHERE category IN ('GUESSED', 'CONFUSED', 'REVIEW');
