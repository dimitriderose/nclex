-- Null means the account is waiting for an admin to approve it.
ALTER TABLE users ADD COLUMN approved_at TIMESTAMPTZ;

-- Every account made before approval existed keeps working.
UPDATE users SET approved_at = created_at;

-- So that a backend from before this column, as during a deploy or after a rollback, doesn't
-- leave its sign-ups locked out. This one always writes the value, null included.
ALTER TABLE users ALTER COLUMN approved_at SET DEFAULT now();

-- The one current sign-up code. The row is there from the start, so that it can be locked.
-- The code is made the first time an admin asks for the link.
CREATE TABLE signup_code (
    id   SMALLINT    PRIMARY KEY CHECK (id = 1),
    code VARCHAR(64)
);

INSERT INTO signup_code (id) VALUES (1);
