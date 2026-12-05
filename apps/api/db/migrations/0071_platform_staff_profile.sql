-- Richer staff profiles for the admin console: contact and work details, and a profile picture.
ALTER TABLE platform_users
  ADD COLUMN IF NOT EXISTS phone             TEXT,
  ADD COLUMN IF NOT EXISTS job_title         TEXT,
  ADD COLUMN IF NOT EXISTS department        TEXT,
  ADD COLUMN IF NOT EXISTS location          TEXT,
  ADD COLUMN IF NOT EXISTS timezone          TEXT,
  ADD COLUMN IF NOT EXISTS bio               TEXT,
  -- when the picture last changed: doubles as its cache version, so the session can say whether there is one without a join
  ADD COLUMN IF NOT EXISTS avatar_updated_at TIMESTAMPTZ;

-- The picture itself, kept apart so the bytes are never read with every staff lookup. Checked as PNG/JPEG, at most 256 KB.
CREATE TABLE IF NOT EXISTS platform_user_avatars (
  user_id     UUID PRIMARY KEY REFERENCES platform_users (id) ON DELETE CASCADE,
  mime        TEXT NOT NULL CHECK (mime IN ('image/png', 'image/jpeg')),
  content     BYTEA NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON platform_user_avatars TO barakah_platform;
