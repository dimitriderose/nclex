-- The drug class or condition a question tests, one level below the NCLEX category (PRD 5.7.2).
-- NULL on questions saved before this column existed.
ALTER TABLE generated_questions ADD COLUMN subtopic VARCHAR(100);
