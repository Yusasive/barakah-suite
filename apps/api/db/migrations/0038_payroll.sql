-- Milestone 4 Slice 3 (M4-S3): Payroll module (PRD PAY-001 .. PAY-014)
-- Salary components, structures, effective-dated assignments, versioned statutory tables,
-- payroll runs with duplicate/future-period guards, frozen payslip snapshots, and adjustments.

-- --------------------------------------------------------------------------- salary_components
CREATE TABLE salary_components (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code           TEXT        NOT NULL,
  name           TEXT        NOT NULL,
  kind           TEXT        NOT NULL CHECK (kind IN ('earning', 'deduction')),
  calc_type      TEXT        NOT NULL CHECK (calc_type IN ('fixed', 'percent', 'formula')),
  default_amount BIGINT      NOT NULL DEFAULT 0 CHECK (default_amount >= 0),
  percent_bps    INTEGER     NOT NULL DEFAULT 0 CHECK (percent_bps >= 0 AND percent_bps <= 100000),
  percent_base   TEXT        NOT NULL DEFAULT 'basic' CHECK (percent_base IN ('basic', 'gross')),
  formula        TEXT,
  is_taxable     BOOLEAN     NOT NULL DEFAULT TRUE,
  is_pensionable BOOLEAN     NOT NULL DEFAULT FALSE,
  is_active      BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE UNIQUE INDEX salary_components_code_live
  ON salary_components (tenant_id, lower(btrim(code))) WHERE is_active;

ALTER TABLE salary_components ENABLE ROW LEVEL SECURITY;
ALTER TABLE salary_components FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON salary_components FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON salary_components FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON salary_components TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON salary_components TO barakah_app;

-- --------------------------------------------------------------------------- salary_structures
CREATE TABLE salary_structures (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name        TEXT        NOT NULL,
  description TEXT,
  is_active   BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE UNIQUE INDEX salary_structures_name_live
  ON salary_structures (tenant_id, lower(btrim(name))) WHERE is_active;

ALTER TABLE salary_structures ENABLE ROW LEVEL SECURITY;
ALTER TABLE salary_structures FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON salary_structures FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON salary_structures FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON salary_structures TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON salary_structures TO barakah_app;

-- --------------------------------------------------------------------------- salary_structure_lines
CREATE TABLE salary_structure_lines (
  id                   UUID    PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID    NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  structure_id         UUID    NOT NULL,
  component_id         UUID    NOT NULL,
  amount_override      BIGINT  CHECK (amount_override IS NULL OR amount_override >= 0),
  percent_bps_override INTEGER CHECK (percent_bps_override IS NULL OR (percent_bps_override >= 0 AND percent_bps_override <= 100000)),
  formula_override     TEXT,
  sort_order           INTEGER NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, structure_id, component_id),
  FOREIGN KEY (tenant_id, structure_id) REFERENCES salary_structures(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, component_id) REFERENCES salary_components(tenant_id, id)
);

ALTER TABLE salary_structure_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE salary_structure_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON salary_structure_lines FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON salary_structure_lines FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON salary_structure_lines TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON salary_structure_lines TO barakah_app;

-- --------------------------------------------------------------------------- employee_salary_assignments
CREATE TABLE employee_salary_assignments (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id    UUID        NOT NULL,
  structure_id   UUID        NOT NULL,
  base_salary    BIGINT      NOT NULL CHECK (base_salary > 0),
  effective_from DATE        NOT NULL,
  effective_to   DATE,
  created_by     UUID        REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  FOREIGN KEY (tenant_id, employee_id)  REFERENCES employees(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, structure_id) REFERENCES salary_structures(tenant_id, id)
);

CREATE INDEX emp_salary_assign_lookup
  ON employee_salary_assignments (tenant_id, employee_id, effective_from DESC);

ALTER TABLE employee_salary_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE employee_salary_assignments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON employee_salary_assignments FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON employee_salary_assignments FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON employee_salary_assignments TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON employee_salary_assignments TO barakah_app;

-- --------------------------------------------------------------------------- statutory_tables
CREATE TABLE statutory_tables (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name                 TEXT        NOT NULL,
  effective_from       DATE        NOT NULL,
  is_verified          BOOLEAN     NOT NULL DEFAULT FALSE,
  verified_by          UUID        REFERENCES users(id),
  verified_at          TIMESTAMPTZ,
  paye_bands           JSONB       NOT NULL,
  cra_fixed_kobo       BIGINT      NOT NULL DEFAULT 20000000 CHECK (cra_fixed_kobo >= 0),
  cra_min_pct_bps      INTEGER     NOT NULL DEFAULT 100      CHECK (cra_min_pct_bps >= 0 AND cra_min_pct_bps <= 10000),
  cra_gross_pct_bps    INTEGER     NOT NULL DEFAULT 2000     CHECK (cra_gross_pct_bps >= 0 AND cra_gross_pct_bps <= 10000),
  min_tax_bps          INTEGER     NOT NULL DEFAULT 100      CHECK (min_tax_bps >= 0 AND min_tax_bps <= 10000),
  pension_employee_bps INTEGER     NOT NULL DEFAULT 800      CHECK (pension_employee_bps >= 0 AND pension_employee_bps <= 5000),
  pension_employer_bps INTEGER     NOT NULL DEFAULT 1000     CHECK (pension_employer_bps >= 0 AND pension_employer_bps <= 5000),
  nhf_employee_bps     INTEGER     NOT NULL DEFAULT 250      CHECK (nhf_employee_bps >= 0 AND nhf_employee_bps <= 5000),
  nhf_enabled          BOOLEAN     NOT NULL DEFAULT TRUE,
  notes                TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE INDEX statutory_tables_eff
  ON statutory_tables (tenant_id, effective_from DESC);

ALTER TABLE statutory_tables ENABLE ROW LEVEL SECURITY;
ALTER TABLE statutory_tables FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON statutory_tables FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON statutory_tables FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON statutory_tables TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON statutory_tables TO barakah_app;

-- --------------------------------------------------------------------------- payroll_runs
CREATE TABLE payroll_runs (
  id                     UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  number                 TEXT        NOT NULL,
  run_type               TEXT        NOT NULL DEFAULT 'regular' CHECK (run_type IN ('regular', 'thirteenth_month', 'bonus')),
  period_year            INTEGER     NOT NULL CHECK (period_year >= 2000 AND period_year <= 2100),
  period_month           INTEGER     NOT NULL CHECK (period_month >= 1 AND period_month <= 12),
  branch_id              UUID,
  department_id          UUID,
  statutory_table_id     UUID,
  status                 TEXT        NOT NULL DEFAULT 'draft'
                         CHECK (status IN ('draft', 'calculated', 'pending_approval', 'approved', 'posted', 'paid', 'rejected', 'cancelled')),
  workflow_id            UUID,
  posting_journal_id     UUID,
  payment_journal_id     UUID,
  payment_account_id     UUID,
  paid_at                TIMESTAMPTZ,
  total_gross            BIGINT      NOT NULL DEFAULT 0,
  total_deductions       BIGINT      NOT NULL DEFAULT 0,
  total_net              BIGINT      NOT NULL DEFAULT 0,
  total_paye             BIGINT      NOT NULL DEFAULT 0,
  total_pension_employee BIGINT      NOT NULL DEFAULT 0,
  total_pension_employer BIGINT      NOT NULL DEFAULT 0,
  total_nhf              BIGINT      NOT NULL DEFAULT 0,
  employee_count         INTEGER     NOT NULL DEFAULT 0,
  notes                  TEXT,
  created_by             UUID        NOT NULL REFERENCES users(id),
  approved_by            UUID        REFERENCES users(id),
  approved_at            TIMESTAMPTZ,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, branch_id)          REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, department_id)      REFERENCES departments(tenant_id, id),
  FOREIGN KEY (tenant_id, statutory_table_id) REFERENCES statutory_tables(tenant_id, id),
  FOREIGN KEY (tenant_id, workflow_id)        REFERENCES workflow_instances(tenant_id, id),
  FOREIGN KEY (tenant_id, posting_journal_id) REFERENCES journal_entries(tenant_id, id),
  FOREIGN KEY (tenant_id, payment_journal_id) REFERENCES journal_entries(tenant_id, id),
  FOREIGN KEY (tenant_id, payment_account_id) REFERENCES accounts(tenant_id, id)
);

-- PAY-005: only one non-cancelled run per period, run_type, branch, and department
CREATE UNIQUE INDEX payroll_runs_period_scope_uniq
  ON payroll_runs (
    tenant_id,
    run_type,
    period_year,
    period_month,
    COALESCE(branch_id,     '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(department_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) WHERE status <> 'cancelled';

CREATE INDEX payroll_runs_period_idx ON payroll_runs (tenant_id, period_year DESC, period_month DESC);

ALTER TABLE payroll_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payroll_runs FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON payroll_runs FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON payroll_runs TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON payroll_runs TO barakah_app;

-- --------------------------------------------------------------------------- payroll_run_items (payslips)
CREATE TABLE payroll_run_items (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_id             UUID        NOT NULL,
  employee_id        UUID        NOT NULL,
  employee_name      TEXT        NOT NULL,
  staff_no           TEXT        NOT NULL,
  department_name    TEXT,
  designation_name   TEXT,
  bank_name          TEXT,
  bank_account_name  TEXT,
  bank_account_last4 TEXT,
  structure_name     TEXT,
  basic_pay          BIGINT      NOT NULL DEFAULT 0,
  gross_pay          BIGINT      NOT NULL DEFAULT 0,
  taxable_pay        BIGINT      NOT NULL DEFAULT 0,
  pensionable_pay    BIGINT      NOT NULL DEFAULT 0,
  paye               BIGINT      NOT NULL DEFAULT 0,
  pension_employee   BIGINT      NOT NULL DEFAULT 0,
  pension_employer   BIGINT      NOT NULL DEFAULT 0,
  nhf                BIGINT      NOT NULL DEFAULT 0,
  other_deductions   BIGINT      NOT NULL DEFAULT 0,
  total_deductions   BIGINT      NOT NULL DEFAULT 0,
  net_pay            BIGINT      NOT NULL DEFAULT 0,
  lines_json         JSONB       NOT NULL DEFAULT '[]'::jsonb,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, run_id, employee_id),
  FOREIGN KEY (tenant_id, run_id)      REFERENCES payroll_runs(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees(tenant_id, id)
);

ALTER TABLE payroll_run_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_run_items FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payroll_run_items FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON payroll_run_items FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON payroll_run_items TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON payroll_run_items TO barakah_app;

-- --------------------------------------------------------------------------- payroll_adjustments
CREATE TABLE payroll_adjustments (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_id      UUID        NOT NULL,
  employee_id UUID        NOT NULL,
  kind        TEXT        NOT NULL CHECK (kind IN ('earning', 'deduction')),
  label       TEXT        NOT NULL,
  amount      BIGINT      NOT NULL CHECK (amount > 0),
  is_taxable  BOOLEAN     NOT NULL DEFAULT TRUE,
  reason      TEXT,
  created_by  UUID        REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, run_id)      REFERENCES payroll_runs(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees(tenant_id, id)
);

ALTER TABLE payroll_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_adjustments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payroll_adjustments FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON payroll_adjustments FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON payroll_adjustments TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON payroll_adjustments TO barakah_app;
