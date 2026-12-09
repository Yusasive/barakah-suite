-- 0101_qard_hasan_payroll_deduction.sql
-- A Qard Hasan loan to a staff member is repaid through payroll: the loan carries a monthly repayment amount and
-- starts on first_due_date; every regular payroll run from that month deducts min(monthly amount, outstanding).
-- payroll_qard_deductions keeps which loan each deduction belongs to, so approving the run can record the repayment.

ALTER TABLE qard_hasan_loans
  ADD COLUMN IF NOT EXISTS monthly_repayment_kobo BIGINT
    CHECK (monthly_repayment_kobo IS NULL OR monthly_repayment_kobo > 0),
  ADD COLUMN IF NOT EXISTS deduct_via_payroll     BOOLEAN NOT NULL DEFAULT true;

-- Loans made before this: the instalment the schedule already set (principal / tenure).
UPDATE qard_hasan_loans
   SET monthly_repayment_kobo = GREATEST(1, principal_kobo / tenure_months)
 WHERE monthly_repayment_kobo IS NULL;

CREATE TABLE IF NOT EXISTS payroll_qard_deductions (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_id      UUID        NOT NULL,
  employee_id UUID        NOT NULL,
  loan_id     UUID        NOT NULL,
  amount_kobo BIGINT      NOT NULL CHECK (amount_kobo > 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (run_id, loan_id),
  FOREIGN KEY (tenant_id, run_id)      REFERENCES payroll_runs(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees(tenant_id, id),
  FOREIGN KEY (tenant_id, loan_id)     REFERENCES qard_hasan_loans(tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS payroll_qard_deductions_loan_idx ON payroll_qard_deductions (tenant_id, loan_id);

ALTER TABLE payroll_qard_deductions ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_qard_deductions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON payroll_qard_deductions;
CREATE POLICY tenant_isolation ON payroll_qard_deductions FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS platform_read ON payroll_qard_deductions;
CREATE POLICY platform_read ON payroll_qard_deductions FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON payroll_qard_deductions TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON payroll_qard_deductions TO barakah_app;
