-- Staff are invited, not handed credentials: the invitation link lets the person choose their own password and set up
-- their authenticator app (from a QR code) themselves. Until they finish, the account is 'invited' and cannot sign in,
-- and has no password or authenticator secret yet.
ALTER TABLE platform_users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE platform_users ALTER COLUMN totp_secret_enc DROP NOT NULL;

ALTER TABLE platform_users DROP CONSTRAINT IF EXISTS platform_users_status_check;
ALTER TABLE platform_users
  ADD CONSTRAINT platform_users_status_check CHECK (status IN ('active', 'disabled', 'invited'));

ALTER TABLE platform_users
  -- the SHA-256 of the link's token: the token itself is only ever in the e-mail
  ADD COLUMN IF NOT EXISTS invite_token_hash  TEXT,
  ADD COLUMN IF NOT EXISTS invite_expires_at  TIMESTAMPTZ,
  -- the authenticator secret offered during set-up, kept until the person proves it works with a code
  ADD COLUMN IF NOT EXISTS pending_totp_enc   TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS platform_users_invite_token_idx
  ON platform_users (invite_token_hash) WHERE invite_token_hash IS NOT NULL;

-- an active account always has both, so sign-in never meets an account it cannot check
ALTER TABLE platform_users DROP CONSTRAINT IF EXISTS platform_users_active_has_credentials;
ALTER TABLE platform_users
  ADD CONSTRAINT platform_users_active_has_credentials
  CHECK (status <> 'active' OR (password_hash IS NOT NULL AND totp_secret_enc IS NOT NULL));
