-- OPS-02: built-in error monitoring. Errors from the API, the background jobs and both web apps are grouped by a
-- fingerprint, kept for 30 days, shown in the staff console, and announced to staff by e-mail. Platform-only: the
-- business app role has no access at all; the API records errors through the platform role.

CREATE TABLE error_groups (
  id              UUID        PRIMARY KEY,
  fingerprint     TEXT        NOT NULL UNIQUE,
  source          TEXT        NOT NULL CHECK (source IN ('api', 'worker', 'web', 'admin', 'system')),
  name            TEXT        NOT NULL,
  message         TEXT        NOT NULL,
  location        TEXT,                                   -- route or top stack frame
  status          TEXT        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'muted')),
  event_count     BIGINT      NOT NULL DEFAULT 0,
  first_seen      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen       TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at     TIMESTAMPTZ,
  resolved_by     UUID        REFERENCES platform_users(id),
  last_alerted_at TIMESTAMPTZ,
  alerted_count   BIGINT      NOT NULL DEFAULT 0          -- event_count when the last alert went out
);
CREATE INDEX error_groups_recent_idx ON error_groups (status, last_seen DESC);

CREATE TABLE error_events (
  id          BIGSERIAL   PRIMARY KEY,
  group_id    UUID        NOT NULL REFERENCES error_groups(id) ON DELETE CASCADE,
  at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  source      TEXT        NOT NULL,
  method      TEXT,
  path        TEXT,
  http_status INT,
  request_id  TEXT,
  company_id  UUID,
  user_id     UUID,
  message     TEXT        NOT NULL,
  stack       TEXT,
  context     JSONB       NOT NULL DEFAULT '{}'
);
CREATE INDEX error_events_group_idx ON error_events (group_id, at DESC);
CREATE INDEX error_events_at_idx ON error_events (at);

-- The latest view of the queues, written by the health check each minute
CREATE TABLE system_health (
  key        TEXT        PRIMARY KEY,
  value      JSONB       NOT NULL,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON error_groups, error_events, system_health TO barakah_platform;
GRANT USAGE ON SEQUENCE error_events_id_seq TO barakah_platform;

-- Viewing and handling errors become staff permissions; super admins hold both
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'platform_roles') THEN
    UPDATE platform_roles SET permissions = array_append(permissions, 'system:read'), updated_at = now()
     WHERE key = 'super_admin' AND NOT ('system:read' = ANY(permissions));
    UPDATE platform_roles SET permissions = array_append(permissions, 'system:manage'), updated_at = now()
     WHERE key = 'super_admin' AND NOT ('system:manage' = ANY(permissions));
  END IF;
END $$;
