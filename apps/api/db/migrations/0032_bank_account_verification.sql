-- A bank account added with its bank and number is checked with the bank: the name the bank holds the account in is kept, so a
-- wrong number is caught when it is entered and anyone can see who the account belongs to.
ALTER TABLE bank_accounts
  ADD COLUMN bank_code      TEXT,
  ADD COLUMN account_holder TEXT,
  ADD COLUMN verified_at    TIMESTAMPTZ;
