-- What platform staff do, kept apart from every business's own audit log (PRD AUD-001: every sign-in, failed sign-in and change is recorded).
-- Append-only by permission: the staff role may add and read entries, and holds no right to change or remove one.
CREATE TABLE platform_audit (
  id           UUID PRIMARY KEY,
  at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  staff_id     UUID REFERENCES platform_users (id),
  staff_name   TEXT NOT NULL,                            -- as written at the time, so history still reads right if the account is renamed or disabled
  action       TEXT NOT NULL,
  entity_type  TEXT,
  entity_id    TEXT,
  summary      TEXT NOT NULL,
  ip           TEXT
);
CREATE INDEX platform_audit_at_idx ON platform_audit (at DESC, id DESC);
GRANT SELECT, INSERT ON platform_audit TO barakah_platform;

-- Who dealt with each request from the public site, and when (the time column already exists).
ALTER TABLE enquiries ADD COLUMN handled_by UUID REFERENCES platform_users (id);
