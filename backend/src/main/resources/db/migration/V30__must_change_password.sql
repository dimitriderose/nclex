-- Set by an admin's temporary password; cleared once the student chooses their own.
ALTER TABLE users ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
