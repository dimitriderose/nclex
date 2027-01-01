-- Select-all answers can earn part of a mark: +1 per right pick, -1 per wrong pick, never below 0,
-- out of the number of right answers. Answers already given keep the mark they had.
ALTER TABLE question_attempts ADD COLUMN credit DOUBLE PRECISION;
UPDATE question_attempts SET credit = CASE WHEN correct THEN 1 ELSE 0 END;
ALTER TABLE question_attempts
    ALTER COLUMN credit SET NOT NULL,
    ADD CONSTRAINT question_attempts_credit_range CHECK (credit >= 0 AND credit <= 1);

-- An exam's right answers are the sum of their credit.
ALTER TABLE exam_sessions ALTER COLUMN correct_count TYPE DOUBLE PRECISION;
