-- The authenticator app's key, encrypted, and the last 30 second step a code was accepted for,
-- so that no code works twice. two_factor_at is when setup was finished; null means not yet.
ALTER TABLE users ADD COLUMN totp_secret TEXT;
ALTER TABLE users ADD COLUMN totp_enabled_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN totp_last_step BIGINT;
ALTER TABLE users ADD COLUMN two_factor_at TIMESTAMPTZ;

-- The domain (relying party id) where the passkey was made or last used. It counts as a second
-- step only while that is the app's domain. Null for the passkeys there already are: one made for
-- another address can't work here, and counting it would lock its owner out.
ALTER TABLE webauthn_credentials ADD COLUMN factor_rp_id VARCHAR(255);

-- One use each, stored only as bcrypt hashes.
CREATE TABLE recovery_codes (
    id         UUID         PRIMARY KEY,
    user_id    UUID         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    code_hash  VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
    used_at    TIMESTAMPTZ
);

CREATE INDEX idx_recovery_codes_user_id ON recovery_codes (user_id);

-- What an admin has chosen for the whole site. The row is there from the start; null means no
-- choice yet, so the property nclex.two-factor.required applies.
CREATE TABLE app_settings (
    id                  SMALLINT PRIMARY KEY CHECK (id = 1),
    two_factor_required BOOLEAN
);

INSERT INTO app_settings (id) VALUES (1);
