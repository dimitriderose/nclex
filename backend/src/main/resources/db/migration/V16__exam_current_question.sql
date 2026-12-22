-- The question an exam is waiting on, so that resuming shows the same one.
ALTER TABLE exam_sessions
    ADD COLUMN current_question_id UUID REFERENCES generated_questions(id) ON DELETE SET NULL;
