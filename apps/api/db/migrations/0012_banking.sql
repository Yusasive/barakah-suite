-- Bank accounts, statement import, matching, reconciliation and transfers (PRD ACC-082 to ACC-085).

-- A bank account is a name and number a person recognises, tied to the ledger account its money is booked in.
CREATE TABLE bank_accounts (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id),
  name              TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 100),
  bank_name         TEXT,
  account_number    TEXT CHECK (account_number IS NULL OR account_number ~ '^[0-9]{6,20}$'),
  currency          CHAR(3) NOT NULL DEFAULT 'NGN',
  ledger_account_id UUID NOT NULL,
  is_default        BOOLEAN NOT NULL DEFAULT false,         -- the account behind the BANK_DEFAULT mapping
  is_active         BOOLEAN NOT NULL DEFAULT true,
  created_by        UUID REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, ledger_account_id),                    -- one bank account per ledger account
  FOREIGN KEY (tenant_id, ledger_account_id) REFERENCES accounts (tenant_id, id)
);
CREATE UNIQUE INDEX bank_accounts_one_default_idx ON bank_accounts (tenant_id) WHERE is_default;

-- Money paid out and received can now say which bank it went through.
ALTER TABLE supplier_payments ADD COLUMN bank_account_id UUID;
ALTER TABLE supplier_payments ADD CONSTRAINT supplier_payments_bank_fk FOREIGN KEY (tenant_id, bank_account_id) REFERENCES bank_accounts (tenant_id, id);

CREATE TABLE bank_statement_imports (
  id               UUID PRIMARY KEY,
  tenant_id        UUID NOT NULL REFERENCES tenants(id),
  bank_account_id  UUID NOT NULL,
  source           TEXT NOT NULL CHECK (source IN ('csv','rows')),
  file_name        TEXT,
  lines_in_file    INTEGER NOT NULL,
  lines_added      INTEGER NOT NULL,
  lines_skipped    INTEGER NOT NULL,                        -- already imported earlier
  date_from        DATE,
  date_to          DATE,
  imported_by      UUID REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, bank_account_id) REFERENCES bank_accounts (tenant_id, id)
);

-- One line of a bank statement. Amount is signed: money in is positive, money out negative.
CREATE TABLE bank_statement_lines (
  id                    UUID PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id),
  bank_account_id       UUID NOT NULL,
  import_id             UUID NOT NULL,
  txn_date              DATE NOT NULL,
  description           TEXT NOT NULL,
  reference             TEXT,
  amount                BIGINT NOT NULL CHECK (amount <> 0),
  balance               BIGINT,
  fingerprint           TEXT NOT NULL,                      -- re-importing the same file adds nothing
  matched_journal_line_id UUID REFERENCES journal_lines(id),
  matched_at            TIMESTAMPTZ,
  matched_by            UUID REFERENCES users(id),
  booked_entry_id       UUID,                                -- set when the line was booked straight from the statement (a bank charge)
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, bank_account_id, fingerprint),
  UNIQUE (tenant_id, id),
  CHECK ((matched_journal_line_id IS NULL) = (matched_at IS NULL)),
  FOREIGN KEY (tenant_id, bank_account_id) REFERENCES bank_accounts (tenant_id, id),
  FOREIGN KEY (tenant_id, import_id) REFERENCES bank_statement_imports (tenant_id, id)
);
-- A ledger line can be cleared against one statement line only.
CREATE UNIQUE INDEX bank_statement_lines_one_match_idx ON bank_statement_lines (matched_journal_line_id) WHERE matched_journal_line_id IS NOT NULL;
CREATE INDEX bank_statement_lines_account_idx ON bank_statement_lines (tenant_id, bank_account_id, txn_date);

-- What the bank said never changes. Only the match may be set or cleared.
CREATE FUNCTION bank_statement_line_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'A bank statement line cannot be deleted' USING ERRCODE = 'check_violation'; END IF;
  IF NEW.txn_date IS DISTINCT FROM OLD.txn_date OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.reference IS DISTINCT FROM OLD.reference OR NEW.bank_account_id IS DISTINCT FROM OLD.bank_account_id OR NEW.fingerprint IS DISTINCT FROM OLD.fingerprint THEN
    RAISE EXCEPTION 'A bank statement line cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bank_statement_line_freeze BEFORE UPDATE OR DELETE ON bank_statement_lines FOR EACH ROW EXECUTE FUNCTION bank_statement_line_freeze();

-- A reconciliation: "at this date the bank said this much" and whether the books agree (ACC-083). Saved as a draft, finished, or reopened.
CREATE TABLE bank_reconciliations (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id),
  bank_account_id   UUID NOT NULL,
  as_of             DATE NOT NULL,
  statement_balance BIGINT NOT NULL,
  note              TEXT,
  status            TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','finished')),
  finished_at       TIMESTAMPTZ,
  finished_by       UUID REFERENCES users(id),
  reopened_count    INTEGER NOT NULL DEFAULT 0,
  created_by        UUID REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((status = 'finished') = (finished_at IS NOT NULL)),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, bank_account_id) REFERENCES bank_accounts (tenant_id, id)
);
CREATE UNIQUE INDEX bank_reconciliations_one_draft_idx ON bank_reconciliations (tenant_id, bank_account_id) WHERE status = 'draft';
CREATE UNIQUE INDEX bank_reconciliations_as_of_idx ON bank_reconciliations (tenant_id, bank_account_id, as_of) WHERE status = 'finished';

-- Moving money between our own bank and cash accounts is one balanced entry (ACC-085).
CREATE TABLE transfers (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  number        TEXT NOT NULL,
  transfer_date DATE NOT NULL,
  from_account_id UUID NOT NULL,
  to_account_id   UUID NOT NULL,
  amount        BIGINT NOT NULL CHECK (amount > 0),
  reference     TEXT,
  entry_id      UUID NOT NULL,
  idempotency_key TEXT,
  created_by    UUID REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (from_account_id <> to_account_id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, from_account_id) REFERENCES accounts (tenant_id, id),
  FOREIGN KEY (tenant_id, to_account_id) REFERENCES accounts (tenant_id, id)
);

CREATE UNIQUE INDEX transfers_idem_idx ON transfers (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['bank_accounts','bank_statement_imports','bank_statement_lines','bank_reconciliations','transfers']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I FOR ALL TO barakah_app
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    EXECUTE format('CREATE POLICY platform_read ON %I FOR SELECT TO barakah_platform USING (true)', t);
    EXECUTE format('GRANT SELECT ON %I TO barakah_platform', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON bank_accounts, bank_statement_lines, bank_reconciliations, bank_statement_imports TO barakah_app;
GRANT SELECT, INSERT ON transfers TO barakah_app;
