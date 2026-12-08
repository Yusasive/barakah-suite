-- 0093_qard_hasan_staff.sql
-- Allow Qard Hasan (benevolent) loans to be issued directly to HR staff members
-- while keeping legacy beneficiary_id links intact.

ALTER TABLE qard_hasan_loans
  ALTER COLUMN beneficiary_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS employee_id UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'qard_hasan_loans_employee_fk'
  ) THEN
    ALTER TABLE qard_hasan_loans
      ADD CONSTRAINT qard_hasan_loans_employee_fk
      FOREIGN KEY (tenant_id, employee_id) REFERENCES employees(tenant_id, id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'qard_hasan_loans_recipient_chk'
  ) THEN
    ALTER TABLE qard_hasan_loans
      ADD CONSTRAINT qard_hasan_loans_recipient_chk
      CHECK (employee_id IS NOT NULL OR beneficiary_id IS NOT NULL);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS qard_hasan_loans_employee_idx
  ON qard_hasan_loans (tenant_id, employee_id)
  WHERE employee_id IS NOT NULL;
