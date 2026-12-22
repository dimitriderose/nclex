-- AI flashcards from rationales (PRD 5.7.3). Cards live in flagged_questions so they share
-- its spaced-repetition columns, under their own category.
ALTER TABLE flagged_questions DROP CONSTRAINT flagged_questions_category_check;
ALTER TABLE flagged_questions ADD CONSTRAINT flagged_questions_category_check
    CHECK (category IN ('REVIEW', 'WRONG', 'BOOKMARK', 'HARD', 'FLASHCARD'));

-- SHA-256 of the normalized rationale; one card per student per rationale.
ALTER TABLE flagged_questions ADD COLUMN rationale_hash VARCHAR(64);
CREATE UNIQUE INDEX uq_flagged_questions_flashcard_rationale
    ON flagged_questions (user_id, rationale_hash) WHERE category = 'FLASHCARD';

-- WRONG flags made before the calculation was copied onto the flag: without it a dosage
-- question can't be shown or scored in review.
UPDATE flagged_questions f
SET question = jsonb_set(f.question, '{calculation}', g.correct_answer -> 'calculation')
FROM generated_questions g
WHERE f.question_id = g.id
  AND f.category = 'WRONG'
  AND jsonb_typeof(g.correct_answer -> 'calculation') <> 'null'
  AND NOT jsonb_exists(f.question, 'calculation');
