-- Reminders the HR job has sent: appraisal deadlines (coming up and missed), plan review dates and KPI deadlines.
-- One row per reminder. The row is written in the same transaction as the notifications it sends, so a crash, a restart
-- or two runs at once can never send the same reminder twice. A moved deadline is a new due date, so it is reminded again.
CREATE TABLE hr_reminders (
  tenant_id  UUID NOT NULL REFERENCES tenants(id),
  kind       TEXT NOT NULL CHECK (kind ~ '^[a-z0-9_:]{2,60}$'),
  subject_id UUID NOT NULL,
  due_date   DATE NOT NULL,
  sent_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kind, subject_id, due_date)
);

ALTER TABLE hr_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr_reminders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON hr_reminders FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON hr_reminders FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON hr_reminders TO barakah_platform;
GRANT SELECT, INSERT ON hr_reminders TO barakah_app;
