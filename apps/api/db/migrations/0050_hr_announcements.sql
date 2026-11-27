-- HR announcements, memos, policy notices and events.
-- Targeted to all staff, a specific department, or an individual employee.
CREATE TABLE hr_announcements (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  title         TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  body          TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 10000),
  category      TEXT NOT NULL DEFAULT 'announcement'
                  CHECK (category IN ('announcement', 'memo', 'policy', 'event')),
  audience      TEXT NOT NULL DEFAULT 'all'
                  CHECK (audience IN ('all', 'department', 'employee')),
  department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
  employee_id   UUID REFERENCES employees(id) ON DELETE CASCADE,
  pinned        BOOLEAN NOT NULL DEFAULT false,
  author_id     UUID NOT NULL REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (audience = 'all' AND department_id IS NULL AND employee_id IS NULL)
    OR (audience = 'department' AND department_id IS NOT NULL AND employee_id IS NULL)
    OR (audience = 'employee' AND employee_id IS NOT NULL AND department_id IS NULL)
  )
);

CREATE INDEX hr_announcements_tenant_order_idx
  ON hr_announcements (tenant_id, pinned DESC, created_at DESC);

ALTER TABLE hr_announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr_announcements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON hr_announcements FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON hr_announcements FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON hr_announcements TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON hr_announcements TO barakah_app;
