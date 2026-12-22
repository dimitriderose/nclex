-- Whether a bank question's marked answer has been checked. Existing rows become 'unchecked' and
-- are not served until BankAnswerCheckJob passes them.
ALTER TABLE generated_questions
    ADD COLUMN answer_check VARCHAR(20) NOT NULL DEFAULT 'unchecked'
        CHECK (answer_check IN ('unchecked', 'passed', 'failed')),
    ADD COLUMN answer_check_reason TEXT,
    ADD COLUMN answer_check_attempts INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN answer_checked_at TIMESTAMP;

CREATE INDEX idx_generated_questions_unchecked
    ON generated_questions (answer_check_attempts, created_at) WHERE answer_check = 'unchecked';
