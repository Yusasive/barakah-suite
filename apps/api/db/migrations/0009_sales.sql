-- Contacts, sales invoices, receipts, credit notes and the allocations that tie them together (PRD ACC-020 to ACC-045, ACC-080, ACC-081).

CREATE TABLE contacts (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id),
  name              TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 200),
  contact_person    TEXT,
  email             TEXT,
  phone             TEXT,
  phone_digits      TEXT,                                  -- digits only, for duplicate detection. Phone numbers are text, never numbers (L20)
  address           TEXT,
  tax_id            TEXT,
  is_customer       BOOLEAN NOT NULL DEFAULT true,
  is_supplier       BOOLEAN NOT NULL DEFAULT false,
  credit_limit      BIGINT CHECK (credit_limit IS NULL OR credit_limit >= 0),   -- kobo; NULL means no limit
  payment_terms_days INTEGER NOT NULL DEFAULT 14 CHECK (payment_terms_days BETWEEN 0 AND 365),
  is_active         BOOLEAN NOT NULL DEFAULT true,
  created_by        UUID REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (is_customer OR is_supplier),
  UNIQUE (tenant_id, id)
);
CREATE INDEX contacts_name_idx ON contacts (tenant_id, lower(btrim(name)));
CREATE INDEX contacts_phone_idx ON contacts (tenant_id, phone_digits) WHERE phone_digits IS NOT NULL;
CREATE INDEX contacts_email_idx ON contacts (tenant_id, lower(email)) WHERE email IS NOT NULL;

-- A draft has no number: numbers are taken when the invoice is issued, so the sequence has no gaps (ACC-041).
CREATE TABLE sales_invoices (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  number        TEXT,
  contact_id    UUID NOT NULL,
  branch_id     UUID,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','cancelled')),
  issue_date    DATE NOT NULL,
  due_date      DATE NOT NULL,
  currency      CHAR(3) NOT NULL DEFAULT 'NGN',
  gross_total   BIGINT NOT NULL CHECK (gross_total >= 0),
  discount_total BIGINT NOT NULL CHECK (discount_total >= 0),
  net_total     BIGINT NOT NULL CHECK (net_total >= 0),
  vat_total     BIGINT NOT NULL CHECK (vat_total >= 0),
  total         BIGINT NOT NULL CHECK (total > 0),
  notes         TEXT,
  entry_id      UUID,
  issued_at     TIMESTAMPTZ,
  issued_by     UUID REFERENCES users(id),
  cancelled_at  TIMESTAMPTZ,
  cancel_reason TEXT,
  created_by    UUID REFERENCES users(id),
  version       INTEGER NOT NULL DEFAULT 1,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (due_date >= issue_date),
  CHECK (total = net_total + vat_total AND net_total = gross_total - discount_total),
  CHECK ((status = 'draft') = (number IS NULL AND issued_at IS NULL) OR status = 'cancelled'),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
);
CREATE UNIQUE INDEX sales_invoices_number_idx ON sales_invoices (tenant_id, number) WHERE number IS NOT NULL;
CREATE INDEX sales_invoices_contact_idx ON sales_invoices (tenant_id, contact_id, issue_date DESC);
CREATE INDEX sales_invoices_due_idx ON sales_invoices (tenant_id, due_date) WHERE status = 'issued';

CREATE TABLE sales_invoice_lines (
  id             UUID PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id),
  invoice_id     UUID NOT NULL,
  line_no        INTEGER NOT NULL CHECK (line_no > 0),
  description    TEXT NOT NULL CHECK (length(btrim(description)) > 0),
  quantity_milli BIGINT NOT NULL CHECK (quantity_milli > 0),      -- thousandths: 1.5 is 1500
  unit_price     BIGINT NOT NULL CHECK (unit_price >= 0),
  discount_bp    INTEGER NOT NULL DEFAULT 0 CHECK (discount_bp BETWEEN 0 AND 10000),
  tax_rate_bp    INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bp BETWEEN 0 AND 10000),   -- kept on the line, so an old invoice keeps its old rate
  gross          BIGINT NOT NULL,
  discount       BIGINT NOT NULL,
  net            BIGINT NOT NULL,
  vat            BIGINT NOT NULL,
  total          BIGINT NOT NULL,
  UNIQUE (invoice_id, line_no),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES sales_invoices (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE receipts (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  number        TEXT NOT NULL,
  contact_id    UUID NOT NULL,
  branch_id     UUID,
  received_date DATE NOT NULL,
  method        TEXT NOT NULL CHECK (method IN ('cash','bank_transfer','cheque','card','pos','mobile_money')),
  amount        BIGINT NOT NULL CHECK (amount > 0),
  reference     TEXT,
  notes         TEXT,
  entry_id      UUID NOT NULL,
  idempotency_key TEXT,
  created_by    UUID REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, number),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
);
CREATE UNIQUE INDEX receipts_idem_idx ON receipts (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX receipts_contact_idx ON receipts (tenant_id, contact_id, received_date DESC);

CREATE TABLE credit_notes (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  number      TEXT,
  invoice_id  UUID NOT NULL,
  contact_id  UUID NOT NULL,
  status      TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued')),
  issue_date  DATE NOT NULL,
  reason      TEXT NOT NULL CHECK (length(btrim(reason)) > 0),
  lines       JSONB NOT NULL,
  net_total   BIGINT NOT NULL CHECK (net_total >= 0),
  vat_total   BIGINT NOT NULL CHECK (vat_total >= 0),
  total       BIGINT NOT NULL CHECK (total > 0),
  entry_id    UUID,
  created_by  UUID REFERENCES users(id),
  issued_by   UUID REFERENCES users(id),
  issued_at   TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (total = net_total + vat_total),
  CHECK ((status = 'draft') = (number IS NULL)),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES sales_invoices (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
);
CREATE UNIQUE INDEX credit_notes_number_idx ON credit_notes (tenant_id, number) WHERE number IS NOT NULL;

-- What has been applied to an invoice. Append-only: a mistake is corrected by reversing the document, not by editing this.
CREATE TABLE allocations (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  invoice_id  UUID NOT NULL,
  contact_id  UUID NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('receipt','credit_note')),
  source_id   UUID NOT NULL,
  amount      BIGINT NOT NULL CHECK (amount > 0),
  created_by  UUID REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES sales_invoices (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
);
CREATE INDEX allocations_invoice_idx ON allocations (tenant_id, invoice_id);
CREATE INDEX allocations_source_idx ON allocations (tenant_id, source_type, source_id);

-- Once issued, an invoice's money and its lines never change (ACC-040). The application checks first; this is the last line of defence.
CREATE FUNCTION sales_invoice_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' AND (
       NEW.contact_id IS DISTINCT FROM OLD.contact_id OR NEW.total IS DISTINCT FROM OLD.total OR NEW.net_total IS DISTINCT FROM OLD.net_total
       OR NEW.vat_total IS DISTINCT FROM OLD.vat_total OR NEW.issue_date IS DISTINCT FROM OLD.issue_date OR NEW.number IS DISTINCT FROM OLD.number
       OR NEW.entry_id IS DISTINCT FROM OLD.entry_id AND OLD.entry_id IS NOT NULL) THEN
    RAISE EXCEPTION 'An issued invoice cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sales_invoice_freeze BEFORE UPDATE ON sales_invoices FOR EACH ROW EXECUTE FUNCTION sales_invoice_freeze();

CREATE FUNCTION sales_invoice_lines_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s TEXT;
BEGIN
  SELECT status INTO s FROM sales_invoices WHERE tenant_id = COALESCE(NEW.tenant_id, OLD.tenant_id) AND id = COALESCE(NEW.invoice_id, OLD.invoice_id);
  IF s IS NOT NULL AND s <> 'draft' THEN
    RAISE EXCEPTION 'The lines of an issued invoice cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER sales_invoice_lines_freeze BEFORE INSERT OR UPDATE OR DELETE ON sales_invoice_lines FOR EACH ROW EXECUTE FUNCTION sales_invoice_lines_freeze();

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['contacts','sales_invoices','sales_invoice_lines','receipts','credit_notes','allocations']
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

GRANT SELECT, INSERT, UPDATE ON contacts TO barakah_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON credit_notes TO barakah_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON sales_invoices, sales_invoice_lines TO barakah_app;
GRANT SELECT, INSERT ON receipts, allocations TO barakah_app;

CREATE FUNCTION sales_invoice_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'An issued invoice cannot be deleted. Cancel it instead' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER sales_invoice_no_delete BEFORE DELETE ON sales_invoices FOR EACH ROW EXECUTE FUNCTION sales_invoice_no_delete();
