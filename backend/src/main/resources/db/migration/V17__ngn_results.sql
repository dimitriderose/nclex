-- One scored case-study question per row. Cases are not stored, so case_id and question_id
-- are the ids the client was served. A built-in case is always served under the same id, so
-- the unique constraint keeps only the student's first attempt at it.
CREATE TABLE ngn_results (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    case_id         VARCHAR(100) NOT NULL,
    question_id     VARCHAR(100) NOT NULL,
    topic           VARCHAR(255) NOT NULL,
    ncjmm_step      VARCHAR(100),
    score           INTEGER NOT NULL,
    max_score       INTEGER NOT NULL CHECK (max_score > 0),
    answered_at     TIMESTAMPTZ NOT NULL,
    CHECK (score >= 0 AND score <= max_score),
    UNIQUE (user_id, case_id, question_id)
);
