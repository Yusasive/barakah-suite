ALTER TABLE payroll_runs
  ADD COLUMN IF NOT EXISTS employee_ids UUID[];
