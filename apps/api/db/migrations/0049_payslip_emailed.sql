-- When each payslip was last emailed to its employee, so payroll can see who has had theirs and send only the rest.
ALTER TABLE payroll_run_items ADD COLUMN payslip_emailed_at TIMESTAMPTZ;
