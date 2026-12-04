ALTER TABLE tenant_settings
  ADD COLUMN accounting_method TEXT NOT NULL DEFAULT 'accrual' CHECK (accounting_method IN ('accrual','cash'));
