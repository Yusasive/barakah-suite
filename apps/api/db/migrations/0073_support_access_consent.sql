-- Support access becomes consent-based (SEC-06): staff request access, the business approves or denies it, and only
-- an approved, unexpired, unrevoked grant lets the requesting staff member open a read-only session.
--   requested: expires_at is when the unanswered request lapses
--   approved:  expires_at is when access ends (approval time + duration_minutes)
ALTER TABLE support_access_grants
  ADD COLUMN IF NOT EXISTS status           TEXT NOT NULL DEFAULT 'approved'
    CHECK (status IN ('requested', 'approved', 'denied')),
  ADD COLUMN IF NOT EXISTS duration_minutes INT  NOT NULL DEFAULT 30
    CHECK (duration_minutes BETWEEN 5 AND 120),
  ADD COLUMN IF NOT EXISTS decided_at       TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS decided_by       UUID REFERENCES users (id),
  ADD COLUMN IF NOT EXISTS revoked_by_user  UUID REFERENCES users (id),
  ADD COLUMN IF NOT EXISTS last_session_at  TIMESTAMPTZ;
-- rows written before consent existed keep 'approved' (they expired long ago); every new row starts as a request
ALTER TABLE support_access_grants ALTER COLUMN status SET DEFAULT 'requested';

-- the business answers and revokes requests through its own (row-level secured) connection
GRANT UPDATE (status, decided_at, decided_by, expires_at, revoked_at, revoked_by_user)
  ON support_access_grants TO barakah_app;
GRANT UPDATE (last_session_at) ON support_access_grants TO barakah_app;
