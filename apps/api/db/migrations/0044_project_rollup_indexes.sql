-- Composite partial indexes for fast project financial rollups at scale (PRJ-002, PRJ-006).

CREATE INDEX IF NOT EXISTS sales_invoices_project_status_idx
  ON sales_invoices (tenant_id, project_id, status)
  WHERE project_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS bills_project_status_idx
  ON bills (tenant_id, project_id, status)
  WHERE project_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS expense_claims_project_status_idx
  ON expense_claims (tenant_id, project_id, status)
  WHERE project_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS requisitions_project_idx
  ON requisitions (tenant_id, project_id)
  WHERE project_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS payroll_runs_project_status_idx
  ON payroll_runs (tenant_id, project_id, status)
  WHERE project_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS project_timesheets_project_idx
  ON project_timesheets (tenant_id, project_id);
