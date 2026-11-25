-- Milestone 4 Slice 6 (M4-S6): Projects (PRD PRJ-001 .. PRJ-007).
-- Unified status list, positive budget with configurable ceiling, budget lines, tasks/milestones,
-- timesheets, and project_id links on invoices, bills, expenses, requisitions & payroll runs.

-- Configurable budget ceiling per company (PRJ-007: default ₦1,000,000,000 = 100,000,000,000 kobo)
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS project_budget_ceiling BIGINT NOT NULL DEFAULT 100000000000
  CHECK (project_budget_ceiling > 0);

-- 1. Projects (PRJ-001, PRJ-007) ---------------------------------------------
CREATE TABLE projects (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code        TEXT        NOT NULL CHECK (char_length(btrim(code)) BETWEEN 2 AND 40),
  name        TEXT        NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 200),
  client_id   UUID,
  manager_id  UUID        REFERENCES users(id),
  branch_id   UUID,
  start_date  DATE        NOT NULL,
  end_date    DATE,
  budget      BIGINT      NOT NULL CHECK (budget > 0),
  status      TEXT        NOT NULL DEFAULT 'planning'
              CHECK (status IN ('planning', 'active', 'on_hold', 'completed', 'cancelled')),
  description TEXT,
  created_by  UUID        REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (end_date IS NULL OR end_date >= start_date),
  FOREIGN KEY (tenant_id, client_id) REFERENCES contacts(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id)
);
CREATE UNIQUE INDEX projects_code_uniq ON projects (tenant_id, lower(btrim(code)));
CREATE INDEX projects_status_idx ON projects (tenant_id, status);

ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON projects FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON projects FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON projects TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON projects TO barakah_app;

-- 2. Project budget lines by cost category (PRJ-003) -------------------------
CREATE TABLE project_budget_lines (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id    UUID        NOT NULL,
  category      TEXT        NOT NULL CHECK (char_length(btrim(category)) BETWEEN 2 AND 100),
  account_id    UUID,
  budget_amount BIGINT      NOT NULL CHECK (budget_amount > 0),
  notes         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES projects(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts(tenant_id, id)
);
CREATE UNIQUE INDEX project_budget_lines_cat_uniq
  ON project_budget_lines (tenant_id, project_id, lower(btrim(category)));

ALTER TABLE project_budget_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_budget_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON project_budget_lines FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON project_budget_lines FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON project_budget_lines TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON project_budget_lines TO barakah_app;

-- 3. Tasks & milestones (PRJ-004) --------------------------------------------
CREATE TABLE project_tasks (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id   UUID        NOT NULL,
  title        TEXT        NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 200),
  is_milestone BOOLEAN     NOT NULL DEFAULT false,
  owner_id     UUID        REFERENCES users(id),
  due_date     DATE,
  status       TEXT        NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done')),
  completed_at TIMESTAMPTZ,
  sort_order   INTEGER     NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES projects(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE project_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_tasks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON project_tasks FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON project_tasks FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON project_tasks TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON project_tasks TO barakah_app;

-- 4. Timesheets (PRJ-005) ----------------------------------------------------
CREATE TABLE project_timesheets (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id       UUID        NOT NULL,
  employee_id      UUID,
  work_date        DATE        NOT NULL,
  hours_hundredths INTEGER     NOT NULL CHECK (hours_hundredths > 0 AND hours_hundredths <= 2400),
  hourly_rate      BIGINT      NOT NULL DEFAULT 0 CHECK (hourly_rate >= 0),
  cost             BIGINT      NOT NULL DEFAULT 0 CHECK (cost >= 0),
  category         TEXT        NOT NULL DEFAULT 'Labour',
  notes            TEXT,
  created_by       UUID        REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id)  REFERENCES projects(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees(tenant_id, id)
);

ALTER TABLE project_timesheets ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_timesheets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON project_timesheets FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON project_timesheets FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON project_timesheets TO barakah_platform;
GRANT SELECT, INSERT, DELETE ON project_timesheets TO barakah_app;

-- 5. Link invoices, bills, expenses, requisitions & payroll runs to projects (PRJ-002)
ALTER TABLE sales_invoices ADD COLUMN IF NOT EXISTS project_id UUID;
ALTER TABLE sales_invoices ADD CONSTRAINT sales_invoices_project_fk
  FOREIGN KEY (tenant_id, project_id) REFERENCES projects(tenant_id, id);
CREATE INDEX sales_invoices_project_idx ON sales_invoices (tenant_id, project_id) WHERE project_id IS NOT NULL;

ALTER TABLE bills ADD COLUMN IF NOT EXISTS project_id UUID;
ALTER TABLE bills ADD CONSTRAINT bills_project_fk
  FOREIGN KEY (tenant_id, project_id) REFERENCES projects(tenant_id, id);
CREATE INDEX bills_project_idx ON bills (tenant_id, project_id) WHERE project_id IS NOT NULL;

ALTER TABLE expense_claims ADD COLUMN IF NOT EXISTS project_id UUID;
ALTER TABLE expense_claims ADD CONSTRAINT expense_claims_project_fk
  FOREIGN KEY (tenant_id, project_id) REFERENCES projects(tenant_id, id);
CREATE INDEX expense_claims_project_idx ON expense_claims (tenant_id, project_id) WHERE project_id IS NOT NULL;

ALTER TABLE requisitions ADD COLUMN IF NOT EXISTS project_id UUID;
ALTER TABLE requisitions ADD CONSTRAINT requisitions_project_fk
  FOREIGN KEY (tenant_id, project_id) REFERENCES projects(tenant_id, id);

ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS project_id UUID;
ALTER TABLE payroll_runs ADD CONSTRAINT payroll_runs_project_fk
  FOREIGN KEY (tenant_id, project_id) REFERENCES projects(tenant_id, id);
