-- Self-service account deletion (PRD 5.13.4, TDD 12.6.3).
-- deletion_scheduled_at is set only by a student's own request; admin deactivation sets
-- deletion_requested_at alone, and those accounts are never purged.
ALTER TABLE users ADD COLUMN deletion_scheduled_at TIMESTAMPTZ;
CREATE INDEX idx_users_deletion_scheduled ON users (deletion_scheduled_at) WHERE deletion_scheduled_at IS NOT NULL;

-- Question reports outlive their author, anonymised, for clinical safety review.
ALTER TABLE question_reports ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE question_reports DROP CONSTRAINT question_reports_user_id_fkey;
ALTER TABLE question_reports ADD CONSTRAINT question_reports_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
