-- Account settings (PRD 5.13.2): the name in the greeting, and the question mode Practice opens on.
ALTER TABLE users ADD COLUMN display_name VARCHAR(50);
ALTER TABLE users ADD COLUMN question_mode VARCHAR(10) NOT NULL DEFAULT 'MC'
    CHECK (question_mode IN ('MC', 'MIXED', 'NGN'));
