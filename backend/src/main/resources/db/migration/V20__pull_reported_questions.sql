-- A pulled question or case is no longer served, but its attempts and reports stay.
ALTER TABLE generated_questions ADD COLUMN pulled_at TIMESTAMPTZ;

-- Built-in cases live in resources, so only their ids are recorded here.
CREATE TABLE pulled_case_studies (
    case_id   VARCHAR(100) PRIMARY KEY,
    pulled_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Hash: the id is unbounded student input, and a btree entry has a size limit.
CREATE INDEX idx_question_reports_question_id ON question_reports USING hash ((question_data->>'id'));

ALTER TABLE generated_questions ADD COLUMN corrected_at TIMESTAMPTZ;

-- Flashcards made from these rationales are left out of the review queue.
CREATE TABLE withdrawn_rationales (
    rationale_hash VARCHAR(64) PRIMARY KEY
);

-- "Fixed" used to leave the question in service. question_data is student input, so compare as text.
UPDATE generated_questions g SET pulled_at = f.fixed_at
FROM (
    SELECT question_data->>'id' AS id, question_data->>'stem' AS stem,
           COALESCE(MIN(reviewed_at), now()) AS fixed_at
    FROM question_reports
    WHERE status = 'FIXED'
    GROUP BY 1, 2
) f
WHERE f.id = g.id::text AND f.stem = g.stem;

-- Built-in cases have question ids like q1; Claude-written ones have UUIDs.
INSERT INTO pulled_case_studies (case_id, pulled_at)
SELECT c.case_id, COALESCE(MIN(r.reviewed_at), now())
FROM (VALUES
    ('hf-case-1', 'Heart Failure Exacerbation'),
    ('dka-case-1', 'Diabetic Ketoacidosis Management'),
    ('maternal-health-case-1', 'One Hour After a Vaginal Birth'),
    ('pediatric-assessment-case-1', 'School-Age Child With Trouble Breathing'),
    ('pneumonia-case-1', 'Older adult with cough and new confusion'),
    ('postoperative-care-case-1', 'First Evening After Bowel Surgery'),
    ('sepsis-case-1', 'Adult with fever, flank pain and new drowsiness'),
    ('stroke-case-1', 'Sudden Change at Breakfast')
) AS c(case_id, title)
JOIN question_reports r
  ON r.question_data->>'caseTitle' = c.title AND r.question_data->>'id' ~ '^q[0-9]+$'
WHERE r.status = 'FIXED'
GROUP BY c.case_id;
