-- Study Preferences (PRD 5.13.2), used by the Study Plan Generator (PRD 5.7.2).
-- exam_date sits on user_stats as in TDD 12.2; NULL means the student has not set one.
ALTER TABLE user_stats
    ADD COLUMN exam_date           DATE,
    ADD COLUMN daily_study_minutes INTEGER NOT NULL DEFAULT 30
        CHECK (daily_study_minutes IN (15, 30, 60, 90));
