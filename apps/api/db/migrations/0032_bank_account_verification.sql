ALTER TABLE bank_accounts
  ADD COLUMN bank_code      TEXT,
  ADD COLUMN account_holder TEXT,
  ADD COLUMN verified_at    TIMESTAMPTZ;
