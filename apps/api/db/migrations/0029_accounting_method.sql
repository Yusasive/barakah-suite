-- How a business recognises revenue and expenses in its Profit and Loss Statement. The ledger is the same either way: this only
-- chooses the lens the statement is read through. Accrual is the default, and what every company has used until now.
ALTER TABLE tenant_settings
  ADD COLUMN accounting_method TEXT NOT NULL DEFAULT 'accrual' CHECK (accounting_method IN ('accrual','cash'));
