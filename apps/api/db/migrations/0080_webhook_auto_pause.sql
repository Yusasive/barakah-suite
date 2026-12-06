-- FEAT-05 follow-up: an endpoint that keeps failing is paused, and says why, until someone switches it back on.
ALTER TABLE webhook_endpoints
  ADD COLUMN IF NOT EXISTS paused_at    TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS pause_reason TEXT CHECK (length(pause_reason) <= 300);
