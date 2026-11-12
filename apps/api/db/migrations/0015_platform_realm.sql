

CREATE TABLE platform_users (
  id               UUID PRIMARY KEY,
  email            TEXT NOT NULL,
  name             TEXT NOT NULL,
  password_hash    TEXT NOT NULL,
  role             TEXT NOT NULL CHECK (role IN ('super_admin', 'support', 'kyc_reviewer', 'finance')),
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  -- Two-step sign-in is mandatory for platform staff, so a secret is always present. Encrypted like tenant secrets (AES-256-GCM).
  totp_secret_enc  TEXT NOT NULL,
  totp_last_step   BIGINT,                              -- the last accepted code step: a code works once
  failed_attempts  INT NOT NULL DEFAULT 0,
  locked_until     TIMESTAMPTZ,
  last_login_at    TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX platform_users_email_idx ON platform_users (lower(email));

CREATE TABLE platform_sessions (
  id                 UUID PRIMARY KEY,
  user_id            UUID NOT NULL REFERENCES platform_users (id) ON DELETE CASCADE,
  family_id          UUID NOT NULL,                     -- every rotation of one sign-in shares a family
  token_hash         TEXT NOT NULL UNIQUE,              -- sha256 of the refresh token, never the token
  family_started_at  TIMESTAMPTZ NOT NULL,              -- the absolute limit counts from here
  expires_at         TIMESTAMPTZ NOT NULL,              -- idle limit: moves forward on each use
  used_at            TIMESTAMPTZ,                       -- set when rotated; presenting a used token again means theft
  revoked_at         TIMESTAMPTZ,
  user_agent         TEXT,
  ip                 TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX platform_sessions_user_idx ON platform_sessions (user_id, family_id);

-- Only the platform role touches these. barakah_app, the role every tenant request runs as, is deliberately not granted.
GRANT SELECT, INSERT, UPDATE ON platform_users, platform_sessions TO barakah_platform;
GRANT DELETE ON platform_sessions TO barakah_platform;
