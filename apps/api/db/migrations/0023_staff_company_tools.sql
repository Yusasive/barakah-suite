-- Tools for platform staff on the Companies screen: suspend and close with a reason, support actions on people, notes and
-- follow-ups, approvals for the sensitive actions, and saved views.
--
-- The staff database role (barakah_platform) has so far been able to READ across businesses and to write only the staff tables.
-- It now gets a few narrow writes, as COLUMN grants so it can change exactly these fields and nothing else about a business.

-- ---------- Why and when a business was suspended or closed ----------
ALTER TABLE tenants
  ADD COLUMN status_reason     TEXT,
  ADD COLUMN status_changed_at TIMESTAMPTZ,
  ADD COLUMN status_changed_by UUID REFERENCES platform_users(id);
GRANT UPDATE (status, status_reason, status_changed_at, status_changed_by) ON tenants TO barakah_platform;
CREATE POLICY platform_status_write ON tenants FOR UPDATE TO barakah_platform USING (true) WITH CHECK (true);

-- ---------- Support actions on a person: unlock, reset two-step, sign out everywhere ----------
GRANT UPDATE (failed_login_count, locked_until, totp_secret_enc, totp_enabled_at, totp_last_step, recovery_codes)
  ON users TO barakah_platform;
CREATE POLICY platform_support_write ON users FOR UPDATE TO barakah_platform USING (true) WITH CHECK (true);
GRANT SELECT ON refresh_tokens TO barakah_platform;
GRANT UPDATE (revoked_at) ON refresh_tokens TO barakah_platform;

-- ---------- Payment problems on the alerts panel ----------
-- Only what the panel shows (what kind, how it went, the note, when): never the raw message the payment provider sent.
GRANT SELECT (event_type, status, note, received_at) ON payment_provider_events TO barakah_platform;

-- ---------- Staff-only tables ----------
-- They belong to the platform, not to a business, and no business can ever read them: barakah_app is deliberately not granted.
-- Their key is company_id (not tenant_id) because the tenant-isolation rule is for tables a business reads and writes.

CREATE TABLE company_notes (
  id         UUID PRIMARY KEY,
  company_id UUID NOT NULL REFERENCES tenants(id),
  staff_id   UUID REFERENCES platform_users(id),
  staff_name TEXT NOT NULL,                              -- as written at the time, so the history still reads right
  body       TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX company_notes_company_idx ON company_notes (company_id, created_at DESC);

CREATE TABLE company_tags (
  company_id UUID NOT NULL REFERENCES tenants(id),
  tag        TEXT NOT NULL CHECK (tag ~ '^[a-z0-9][a-z0-9 _-]{0,29}$'),
  added_by   UUID REFERENCES platform_users(id),
  added_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, tag)
);

CREATE TABLE company_followups (
  id          UUID PRIMARY KEY,
  company_id  UUID NOT NULL REFERENCES tenants(id),
  due_on      DATE NOT NULL,
  note        TEXT NOT NULL CHECK (length(note) BETWEEN 1 AND 500),
  assigned_to UUID REFERENCES platform_users(id),
  created_by  UUID REFERENCES platform_users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_at     TIMESTAMPTZ,
  done_by     UUID REFERENCES platform_users(id)
);
CREATE INDEX company_followups_open_idx ON company_followups (due_on) WHERE done_at IS NULL;

-- Who looks after a business: at most one staff member each.
CREATE TABLE company_assignments (
  company_id  UUID PRIMARY KEY REFERENCES tenants(id),
  staff_id    UUID NOT NULL REFERENCES platform_users(id),
  assigned_by UUID REFERENCES platform_users(id),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Sensitive actions need a second person. A request waits here until someone else decides it, or it expires.
CREATE TABLE platform_approvals (
  id                UUID PRIMARY KEY,
  action            TEXT NOT NULL CHECK (action IN ('close_company', 'reset_two_step')),
  company_id        UUID NOT NULL REFERENCES tenants(id),
  user_id           UUID REFERENCES users(id),               -- the person, for a two-step reset
  reason            TEXT NOT NULL CHECK (length(reason) BETWEEN 3 AND 1000),
  requested_by      UUID NOT NULL REFERENCES platform_users(id),
  requested_by_name TEXT NOT NULL,
  requested_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at        TIMESTAMPTZ NOT NULL,
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'expired')),
  decided_by        UUID REFERENCES platform_users(id),
  decided_by_name   TEXT,
  decided_at        TIMESTAMPTZ,
  decision_note     TEXT CHECK (decision_note IS NULL OR length(decision_note) <= 1000),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL))
);
-- one open request per action and target, so the same thing is not asked for twice
CREATE UNIQUE INDEX platform_approvals_one_pending_idx
  ON platform_approvals (action, company_id, COALESCE(user_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE status = 'pending';
CREATE INDEX platform_approvals_status_idx ON platform_approvals (status, requested_at DESC);

CREATE TABLE platform_saved_views (
  id         UUID PRIMARY KEY,
  staff_id   UUID NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  filters    JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (staff_id, name)
);

GRANT SELECT, INSERT ON company_notes TO barakah_platform;                     -- notes are never edited or removed
GRANT SELECT, INSERT, DELETE ON company_tags TO barakah_platform;
GRANT SELECT, INSERT ON company_followups TO barakah_platform;
GRANT UPDATE (done_at, done_by) ON company_followups TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON company_assignments TO barakah_platform;
GRANT SELECT, INSERT ON platform_approvals TO barakah_platform;
GRANT UPDATE (status, decided_by, decided_by_name, decided_at, decision_note) ON platform_approvals TO barakah_platform;
GRANT SELECT, INSERT, DELETE ON platform_saved_views TO barakah_platform;
