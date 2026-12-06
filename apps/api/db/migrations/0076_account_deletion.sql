-- People can delete their account (SEC-10, NDPA 2023 right to erasure). A request waits 14 days, so it can be
-- cancelled, then the person's details are anonymised. Financial records they created stay, as the law requires,
-- but no longer say who they were.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS deletion_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deletion_due_at       TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_at            TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS users_deletion_due_idx ON users (deletion_due_at)
  WHERE deletion_due_at IS NOT NULL AND deleted_at IS NULL;

-- The scheduled job finds due accounts with the platform role, which can already read accounts; the queue worker
-- role gets nothing new, so it still sees only its two queues.
