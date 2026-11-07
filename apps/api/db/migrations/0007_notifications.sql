-- In-app notifications, e-mail preferences and delivery log, and the outbox lease (PRD NOTIF-001 to NOTIF-003, TRD 7.13).

CREATE TABLE notifications (
  id         UUID PRIMARY KEY,
  tenant_id  UUID NOT NULL REFERENCES tenants(id),
  user_id    UUID NOT NULL REFERENCES users(id),
  category   TEXT NOT NULL CHECK (category IN ('approvals','security','billing','invoices','reminders','system')),
  title      TEXT NOT NULL,
  body       TEXT,
  link       TEXT,                                   -- an in-app path, never an external URL
  data       JSONB NOT NULL DEFAULT '{}',
  source_event_id BIGINT,                            -- the outbox event that produced it: makes handling idempotent
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_event_id, user_id)
);
CREATE INDEX notifications_user_idx ON notifications (tenant_id, user_id, created_at DESC);
CREATE INDEX notifications_unread_idx ON notifications (tenant_id, user_id) WHERE read_at IS NULL;

-- Which categories a person wants by e-mail. In-app notifications are always on. Security and billing cannot be turned off.
CREATE TABLE notification_preferences (
  tenant_id  UUID NOT NULL REFERENCES tenants(id),
  user_id    UUID NOT NULL REFERENCES users(id),
  category   TEXT NOT NULL CHECK (category IN ('approvals','invoices','reminders')),
  email      BOOLEAN NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, category)
);

-- Delivery record for every e-mail (NOTIF-002). Messages that carry a secret link are never queued here with their body.
CREATE TABLE email_log (
  id                  UUID PRIMARY KEY,
  tenant_id           UUID REFERENCES tenants(id),
  user_id             UUID,
  to_email            TEXT NOT NULL,
  kind                TEXT NOT NULL,
  subject             TEXT NOT NULL,
  body                TEXT,                         -- only for queued notification e-mails; cleared once sent
  status              TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed','dead','bounced')),
  attempts            INTEGER NOT NULL DEFAULT 0,
  next_attempt_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until        TIMESTAMPTZ,
  provider_message_id TEXT,
  last_error          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at             TIMESTAMPTZ
);
CREATE INDEX email_log_due_idx ON email_log (next_attempt_at) WHERE status IN ('queued','failed');
CREATE INDEX email_log_tenant_idx ON email_log (tenant_id, created_at DESC);

ALTER TABLE outbox_events ADD COLUMN locked_until TIMESTAMPTZ, ADD COLUMN dead BOOLEAN NOT NULL DEFAULT false;
DROP INDEX outbox_unpublished_idx;
CREATE INDEX outbox_pending_idx ON outbox_events (id) WHERE published_at IS NULL AND NOT dead;

-- ---------- Row-level security ----------
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['notifications','notification_preferences','email_log']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

CREATE POLICY tenant_isolation ON notifications FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
-- When a request is for a particular person, it sees only that person's notifications, even inside the same company.
CREATE POLICY own_notifications ON notifications AS RESTRICTIVE FOR ALL TO barakah_app
  USING (NULLIF(current_setting('app.user_id', true), '') IS NULL OR user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);
CREATE POLICY platform_read ON notifications FOR SELECT TO barakah_platform USING (true);

CREATE POLICY tenant_isolation ON notification_preferences FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY own_preferences ON notification_preferences AS RESTRICTIVE FOR ALL TO barakah_app
  USING (NULLIF(current_setting('app.user_id', true), '') IS NULL OR user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);
CREATE POLICY platform_read ON notification_preferences FOR SELECT TO barakah_platform USING (true);

-- E-mails with no company (a sign-up confirmation) can be written but not read back by the application.
CREATE POLICY tenant_isolation ON email_log FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY no_company_insert ON email_log FOR INSERT TO barakah_app WITH CHECK (tenant_id IS NULL);
CREATE POLICY platform_read ON email_log FOR SELECT TO barakah_platform USING (true);

-- The background worker sees the two queues across companies, and nothing else.
CREATE POLICY worker_queue ON outbox_events FOR ALL TO barakah_worker USING (true) WITH CHECK (true);
CREATE POLICY worker_queue ON email_log FOR ALL TO barakah_worker USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE ON notifications, notification_preferences TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON email_log TO barakah_app;
GRANT SELECT ON notifications, notification_preferences, email_log TO barakah_platform;
GRANT UPDATE ON outbox_events TO barakah_app;
GRANT SELECT, UPDATE ON outbox_events TO barakah_worker;
GRANT SELECT, UPDATE ON email_log TO barakah_worker;
