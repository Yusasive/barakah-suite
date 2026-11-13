-- Sign in with Google. A person who signs up with Google has no password, so a password is no longer required.
-- An account without one can only be entered through Google (or after they set a password with "forgot password").
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

-- Which outside account (an identity provider's stable subject id) belongs to which person. The subject, not the e-mail
-- address, is what identifies a Google account, because an address can be reassigned to someone else.
CREATE TABLE user_identities (
  id         UUID PRIMARY KEY,
  user_id    UUID NOT NULL REFERENCES users(id),
  provider   TEXT NOT NULL CHECK (provider IN ('google')),
  subject    TEXT NOT NULL,
  email      TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, subject),   -- one Google account can never be attached to two people
  UNIQUE (user_id, provider)    -- and a person has one Google account
);
ALTER TABLE user_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_identities FORCE ROW LEVEL SECURITY;
CREATE POLICY own_identities ON user_identities FOR ALL TO barakah_app
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);
CREATE POLICY platform_read ON user_identities FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT ON user_identities TO barakah_app;
GRANT SELECT ON user_identities TO barakah_platform;
