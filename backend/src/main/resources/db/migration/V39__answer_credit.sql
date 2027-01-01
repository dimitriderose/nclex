-- Select-all answers can earn part of a mark: +1 per right pick, -1 per wrong pick, never below 0,
-- out of the number of right answers. Answers already given keep the mark they had.
ALTER TABLE question_attempts ADD COLUMN credit DOUBLE PRECISION;
UPDATE question_attempts SET credit = CASE WHEN correct THEN 1 ELSE 0 END;
ALTER TABLE question_attempts
    ALTER COLUMN credit SET NOT NULL,
    ADD CONSTRAINT question_attempts_credit_range CHECK (credit >= 0 AND credit <= 1);

-- A backend from before this column (still running during a deploy, or rolled back to) leaves it
-- out, which gives the answer all or nothing by its mark.
CREATE FUNCTION question_attempts_default_credit() RETURNS TRIGGER AS $$
BEGIN
    IF NEW.credit IS NULL THEN
        NEW.credit := CASE WHEN NEW.correct THEN 1 ELSE 0 END;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER question_attempts_default_credit
    BEFORE INSERT ON question_attempts
    FOR EACH ROW EXECUTE FUNCTION question_attempts_default_credit();

-- exam_sessions is left alone: correct_count stays the integer count of fully right answers, which
-- an older backend needs in order to start. Part marks are kept on each answer in question_history.
