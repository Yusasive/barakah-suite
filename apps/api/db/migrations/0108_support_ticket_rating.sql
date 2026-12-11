-- 0108_support_ticket_rating.sql
-- A business rates a resolved ticket (1 to 5, with an optional comment). satisfaction_rating (0096) was read by Staff
-- Performance but nothing ever wrote it, so CSAT always showed a dash.

ALTER TABLE support_tickets
  ADD COLUMN IF NOT EXISTS satisfaction_comment TEXT CHECK (satisfaction_comment IS NULL OR length(satisfaction_comment) <= 500),
  ADD COLUMN IF NOT EXISTS rated_at             TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rated_by             UUID REFERENCES users(id);
