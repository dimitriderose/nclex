-- AI flashcards from rationales (PRD 5.7.3). Cards live in flagged_questions so they share
-- its spaced-repetition columns, under their own category.
ALTER TABLE flagged_questions DROP CONSTRAINT flagged_questions_category_check;
ALTER TABLE flagged_questions ADD CONSTRAINT flagged_questions_category_check
    CHECK (category IN ('REVIEW', 'WRONG', 'BOOKMARK', 'HARD', 'FLASHCARD'));

-- SHA-256 of the normalized rationale; one card per student per rationale.
ALTER TABLE flagged_questions ADD COLUMN rationale_hash VARCHAR(64);
CREATE UNIQUE INDEX uq_flagged_questions_flashcard_rationale
    ON flagged_questions (user_id, rationale_hash) WHERE category = 'FLASHCARD';
