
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
