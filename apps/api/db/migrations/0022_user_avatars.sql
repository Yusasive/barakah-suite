-- A person's profile picture, kept in the database like the company logo. It is small (the app crops it to a square and shrinks it
-- before sending; the server accepts at most 256 KB, PNG or JPEG, checked by content), belongs to the person (not to one company),
-- and has to be readable under the same row rules as everything else.
CREATE TABLE user_avatars (
  user_id    UUID PRIMARY KEY REFERENCES users(id),
  mime       TEXT NOT NULL CHECK (mime IN ('image/png', 'image/jpeg')),
  content    BYTEA NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 262144),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE user_avatars ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_avatars FORCE ROW LEVEL SECURITY;
-- a person can read, replace and remove their own picture
CREATE POLICY own_avatar ON user_avatars FOR ALL TO barakah_app
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);
-- and, inside a company, read the pictures of the people in that company (the team list). Read only.
-- tenant_users is itself limited to the current company, so this never reaches anyone outside it.
CREATE POLICY colleagues_read ON user_avatars FOR SELECT TO barakah_app
  USING (EXISTS (SELECT 1 FROM tenant_users tu WHERE tu.user_id = user_avatars.user_id));
CREATE POLICY platform_read ON user_avatars FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON user_avatars TO barakah_app;
GRANT SELECT ON user_avatars TO barakah_platform;
