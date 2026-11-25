-- Hardening for M4-S3 (Payroll): persist optional employee subset on payroll_runs
-- so recalculations and adjustments preserve the run's chosen employee scope.
ALTER TABLE payroll_runs
  ADD COLUMN IF NOT EXISTS employee_ids UUID[];
