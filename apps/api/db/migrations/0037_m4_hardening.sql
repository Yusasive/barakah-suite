-- Hardening for M4-S1 (Inventory) & M4-S2 (HR):
-- 1. Dedicated idempotency_key column on stock_entries so user references are never overwritten.
-- 2. Field-level encrypted bank account numbers on employees (TRD 11.3) + masked last-4 cache.

ALTER TABLE stock_entries ADD COLUMN idempotency_key TEXT;
CREATE UNIQUE INDEX stock_entries_idem_uniq
  ON stock_entries (tenant_id, created_by, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE employees
  ADD COLUMN bank_account_no_enc BYTEA,
  ADD COLUMN bank_account_last4  TEXT;

UPDATE employees
   SET bank_account_last4 = right(regexp_replace(bank_account_no, '\s+', '', 'g'), 4),
       bank_account_no = NULL
 WHERE bank_account_no IS NOT NULL;
