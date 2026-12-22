-- A rotated token keeps pointing at its successor for a short grace period.
ALTER TABLE refresh_tokens ADD COLUMN replaced_by VARCHAR(255);
ALTER TABLE refresh_tokens ADD COLUMN replaced_at TIMESTAMP;
