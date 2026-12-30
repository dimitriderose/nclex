-- The exam length the student chose; null means adaptive.
ALTER TABLE exam_sessions
    ADD COLUMN question_count INTEGER CHECK (question_count BETWEEN 85 AND 150);
