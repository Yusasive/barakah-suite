-- Ledger core (TRD 6.3 and 7.1). Differences from the TRD draft are deliberate and listed in docs/adr/0002-ledger-hardening.md.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Chart of accounts: extend the foundation table.
ALTER TABLE accounts
  ADD COLUMN subtype   TEXT    NOT NULL DEFAULT 'general',
  ADD COLUMN is_system BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN currency  CHAR(3),
  ADD COLUMN flags     JSONB   NOT NULL DEFAULT '{}';

-- Which account each kind of posting uses, editable per tenant without code changes.
CREATE TABLE account_mappings (
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  key         TEXT NOT NULL,                       -- AR_CONTROL, SALES_REVENUE, VAT_OUTPUT, ...
  account_id  UUID NOT NULL,
  PRIMARY KEY (tenant_id, key),
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts (tenant_id, id)
);

CREATE TABLE fiscal_periods (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  name        TEXT NOT NULL,
  start_date  DATE NOT NULL,
  end_date    DATE NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  closed_at   TIMESTAMPTZ,
  closed_by   UUID,
  CHECK (end_date >= start_date),
  EXCLUDE USING gist (tenant_id WITH =, daterange(start_date, end_date, '[]') WITH &&),
  UNIQUE (tenant_id, id)
);

CREATE TABLE document_sequences (
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  doc_type    TEXT NOT NULL,
  scope       TEXT NOT NULL DEFAULT '',
  prefix      TEXT NOT NULL DEFAULT '',
  next_value  BIGINT NOT NULL DEFAULT 1 CHECK (next_value >= 1),
  PRIMARY KEY (tenant_id, doc_type, scope)
);

CREATE TABLE journal_entries (
  id              UUID PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id),
  entry_no        BIGINT NOT NULL,
  entry_date      DATE NOT NULL,
  period_id       UUID NOT NULL,
  branch_id       UUID,
  source_type     TEXT NOT NULL,
  source_id       UUID NOT NULL,                   -- manual entries use their own id
  memo            TEXT,
  currency        CHAR(3) NOT NULL,
  reversal_of_id  UUID,
  posted_by       UUID,
  posted_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, entry_no),
  -- One posting per source event, and one reversal per entry. NULLS NOT DISTINCT is essential: with plain UNIQUE,
  -- every original entry (reversal_of_id IS NULL) would be treated as different and duplicates would slip through.
  CONSTRAINT journal_entries_one_posting_per_source UNIQUE NULLS NOT DISTINCT (tenant_id, source_type, source_id, reversal_of_id),
  FOREIGN KEY (tenant_id, period_id) REFERENCES fiscal_periods (tenant_id, id),
  FOREIGN KEY (tenant_id, reversal_of_id) REFERENCES journal_entries (tenant_id, id)
);

CREATE TABLE journal_lines (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL,
  entry_id    UUID NOT NULL,
  line_no     SMALLINT NOT NULL,
  account_id  UUID NOT NULL,
  debit       BIGINT NOT NULL DEFAULT 0 CHECK (debit  >= 0),
  credit      BIGINT NOT NULL DEFAULT 0 CHECK (credit >= 0),
  fx_rate     NUMERIC(18,8),
  contact_id  UUID,
  branch_id   UUID,
  project_id  UUID,
  fund_id     UUID,
  memo        TEXT,
  CHECK ((debit = 0) <> (credit = 0)),
  -- Composite keys: a line can never point at another tenant's entry or account.
  FOREIGN KEY (tenant_id, entry_id)   REFERENCES journal_entries (tenant_id, id),
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts (tenant_id, id),
  UNIQUE (entry_id, line_no)
);
CREATE INDEX journal_lines_account_idx ON journal_lines (tenant_id, account_id, entry_id);
CREATE INDEX journal_lines_contact_idx ON journal_lines (tenant_id, contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX journal_lines_fund_idx    ON journal_lines (tenant_id, fund_id)    WHERE fund_id IS NOT NULL;
CREATE INDEX journal_lines_project_idx ON journal_lines (tenant_id, project_id) WHERE project_id IS NOT NULL;
CREATE INDEX journal_entries_date_idx  ON journal_entries (tenant_id, entry_date);

CREATE TABLE period_balances (
  tenant_id     UUID NOT NULL,
  period_id     UUID NOT NULL,
  account_id    UUID NOT NULL,
  branch_id     UUID NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  debit_total   BIGINT NOT NULL DEFAULT 0,
  credit_total  BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, period_id, account_id, branch_id),
  FOREIGN KEY (tenant_id, period_id)  REFERENCES fiscal_periods (tenant_id, id),
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts (tenant_id, id)
);

-- ---------- Ledger guard rails (the last line of defence if application code has a bug) ----------

-- 1. Every entry balances, checked at commit time, and has at least two lines.
CREATE FUNCTION assert_entry_balanced() RETURNS trigger AS $$
DECLARE d BIGINT; c BIGINT; n INTEGER; eid UUID;
BEGIN
  -- IF branches, not CASE: PL/pgSQL plans each statement on first use, so only the branch for this table is resolved.
  IF TG_TABLE_NAME = 'journal_entries' THEN eid := NEW.id; ELSE eid := NEW.entry_id; END IF;
  SELECT COALESCE(SUM(debit),0), COALESCE(SUM(credit),0), COUNT(*) INTO d, c, n FROM journal_lines WHERE entry_id = eid;
  IF n < 2 THEN
    RAISE EXCEPTION 'Journal entry % needs at least two lines (has %)', eid, n USING ERRCODE = 'check_violation';
  END IF;
  IF d <> c THEN
    RAISE EXCEPTION 'Journal entry % is not balanced (debit %, credit %)', eid, d, c USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_entry_balanced_lines AFTER INSERT ON journal_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assert_entry_balanced();
CREATE CONSTRAINT TRIGGER trg_entry_balanced_entry AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assert_entry_balanced();

-- 2. The ledger is append-only.
CREATE FUNCTION forbid_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed: the ledger is append-only', TG_OP, TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
END $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_lines_immutable   BEFORE UPDATE OR DELETE ON journal_lines   FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER trg_entries_immutable BEFORE UPDATE OR DELETE ON journal_entries FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER trg_lines_no_truncate   BEFORE TRUNCATE ON journal_lines   FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();
CREATE TRIGGER trg_entries_no_truncate BEFORE TRUNCATE ON journal_entries FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

-- 3. A new entry must fall inside an open period. FOR SHARE blocks a concurrent period close until we commit.
CREATE FUNCTION assert_period_open() RETURNS trigger AS $$
DECLARE p fiscal_periods%ROWTYPE;
BEGIN
  SELECT * INTO p FROM fiscal_periods WHERE tenant_id = NEW.tenant_id AND id = NEW.period_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Period % does not exist', NEW.period_id USING ERRCODE = 'foreign_key_violation'; END IF;
  IF p.status <> 'open' THEN RAISE EXCEPTION 'Period % is closed', p.name USING ERRCODE = 'check_violation'; END IF;
  IF NEW.entry_date < p.start_date OR NEW.entry_date > p.end_date THEN
    RAISE EXCEPTION 'Entry date % is outside period % (% to %)', NEW.entry_date, p.name, p.start_date, p.end_date USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_period_open BEFORE INSERT ON journal_entries FOR EACH ROW EXECUTE FUNCTION assert_period_open();

-- 4. A reversal must mirror its original's currency and cannot reverse a reversal.
CREATE FUNCTION assert_reversal_valid() RETURNS trigger AS $$
DECLARE o journal_entries%ROWTYPE;
BEGIN
  IF NEW.reversal_of_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO o FROM journal_entries WHERE tenant_id = NEW.tenant_id AND id = NEW.reversal_of_id;
  IF o.reversal_of_id IS NOT NULL THEN RAISE EXCEPTION 'A reversal cannot itself be reversed' USING ERRCODE = 'check_violation'; END IF;
  IF o.currency <> NEW.currency THEN RAISE EXCEPTION 'A reversal must use the original currency' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_reversal_valid BEFORE INSERT ON journal_entries FOR EACH ROW EXECUTE FUNCTION assert_reversal_valid();

-- ---------- Row-level security (same standard policy as every tenant table) ----------
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['account_mappings','fiscal_periods','document_sequences','journal_entries','journal_lines','period_balances']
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

-- ---------- Grants: the ledger tables are insert-only for the application role ----------
GRANT SELECT, INSERT         ON journal_entries, journal_lines TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON period_balances, document_sequences, fiscal_periods TO barakah_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON account_mappings TO barakah_app;
