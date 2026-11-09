-- Bills, supplier payments, supplier credit notes and requisitions (PRD ACC-060 to ACC-065, ACC-080).
-- Mirrors the sales side (0009): drafts have no number, posted documents are frozen, allocations are append-only.

CREATE TABLE bills (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  number        TEXT,                                  -- our own number (BILL-00001), taken when the bill is posted
  contact_id    UUID NOT NULL,
  supplier_ref  TEXT,                                  -- the supplier's own invoice number
  branch_id     UUID,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','posted','cancelled')),
  bill_date     DATE NOT NULL,
  due_date      DATE NOT NULL,
  currency      CHAR(3) NOT NULL DEFAULT 'NGN',
  gross_total   BIGINT NOT NULL CHECK (gross_total >= 0),
  discount_total BIGINT NOT NULL CHECK (discount_total >= 0),
  net_total     BIGINT NOT NULL CHECK (net_total >= 0),
  vat_total     BIGINT NOT NULL CHECK (vat_total >= 0),
  total         BIGINT NOT NULL CHECK (total > 0),
  notes         TEXT,
  entry_id      UUID,
  posted_at     TIMESTAMPTZ,
  posted_by     UUID REFERENCES users(id),
  cancelled_at  TIMESTAMPTZ,
  cancel_reason TEXT,
  created_by    UUID REFERENCES users(id),
  version       INTEGER NOT NULL DEFAULT 1,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (due_date >= bill_date),
  CHECK (total = net_total + vat_total AND net_total = gross_total - discount_total),
  CHECK ((status = 'draft') = (number IS NULL AND posted_at IS NULL) OR status = 'cancelled'),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
);
CREATE UNIQUE INDEX bills_number_idx ON bills (tenant_id, number) WHERE number IS NOT NULL;
-- The same supplier invoice cannot be entered twice (a classic way to pay twice).
CREATE UNIQUE INDEX bills_supplier_ref_idx ON bills (tenant_id, contact_id, lower(supplier_ref)) WHERE supplier_ref IS NOT NULL AND status <> 'cancelled';
CREATE INDEX bills_contact_idx ON bills (tenant_id, contact_id, bill_date DESC);

CREATE TABLE bill_lines (
  id             UUID PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id),
  bill_id        UUID NOT NULL,
  line_no        INTEGER NOT NULL CHECK (line_no > 0),
  account_id     UUID NOT NULL,                        -- the expense (or asset) the cost belongs to
  description    TEXT NOT NULL CHECK (length(btrim(description)) > 0),
  quantity_milli BIGINT NOT NULL CHECK (quantity_milli > 0),
  unit_price     BIGINT NOT NULL CHECK (unit_price >= 0),
  discount_bp    INTEGER NOT NULL DEFAULT 0 CHECK (discount_bp BETWEEN 0 AND 10000),
  tax_rate_bp    INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bp BETWEEN 0 AND 10000),
  gross BIGINT NOT NULL, discount BIGINT NOT NULL, net BIGINT NOT NULL, vat BIGINT NOT NULL, total BIGINT NOT NULL,
  UNIQUE (bill_id, line_no),
  FOREIGN KEY (tenant_id, bill_id) REFERENCES bills (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts (tenant_id, id)
);

-- Money out. A draft goes through the approval workflow; posting needs it approved.
CREATE TABLE supplier_payments (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  number        TEXT,
  contact_id    UUID NOT NULL,
  branch_id     UUID,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','posted')),
  payment_date  DATE NOT NULL,
  method        TEXT NOT NULL CHECK (method IN ('cash','bank_transfer','cheque','card','pos','mobile_money')),
  amount        BIGINT NOT NULL CHECK (amount > 0),
  reference     TEXT,
  notes         TEXT,
  allocations   JSONB NOT NULL DEFAULT '[]',           -- what the payer intends: [{billId, amount}]. Checked again at posting
  workflow_id   UUID,
  entry_id      UUID,
  posted_at     TIMESTAMPTZ,
  posted_by     UUID REFERENCES users(id),
  created_by    UUID REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((status = 'draft') = (number IS NULL)),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
);
CREATE UNIQUE INDEX supplier_payments_number_idx ON supplier_payments (tenant_id, number) WHERE number IS NOT NULL;

CREATE TABLE supplier_credit_notes (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  number      TEXT,
  supplier_ref TEXT,
  bill_id     UUID NOT NULL,
  contact_id  UUID NOT NULL,
  status      TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued')),
  issue_date  DATE NOT NULL,
  reason      TEXT NOT NULL CHECK (length(btrim(reason)) > 0),
  lines       JSONB NOT NULL,                          -- each carries its account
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
  FOREIGN KEY (tenant_id, bill_id) REFERENCES bills (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
);
CREATE UNIQUE INDEX supplier_credit_notes_number_idx ON supplier_credit_notes (tenant_id, number) WHERE number IS NOT NULL;

CREATE TABLE payables_allocations (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  bill_id     UUID NOT NULL,
  contact_id  UUID NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('payment','credit_note')),
  source_id   UUID NOT NULL,
  amount      BIGINT NOT NULL CHECK (amount > 0),
  created_by  UUID REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, bill_id) REFERENCES bills (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
);
CREATE INDEX payables_allocations_bill_idx ON payables_allocations (tenant_id, bill_id);
CREATE INDEX payables_allocations_source_idx ON payables_allocations (tenant_id, source_type, source_id);

-- A staff member asks for money for a stated purpose (ACC-063). Its state lives in the approval workflow.
CREATE TABLE requisitions (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  number        TEXT NOT NULL,
  title         TEXT NOT NULL CHECK (length(btrim(title)) BETWEEN 3 AND 200),
  purpose       TEXT,
  amount        BIGINT NOT NULL CHECK (amount > 0),
  requester_id  UUID NOT NULL REFERENCES users(id),
  payee_contact_id UUID,
  needed_by     DATE,
  branch_id     UUID,
  workflow_id   UUID NOT NULL,
  paid_entry_id UUID,
  paid_at       TIMESTAMPTZ,
  paid_by       UUID REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, number),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, payee_contact_id) REFERENCES contacts (tenant_id, id)
);
CREATE INDEX requisitions_requester_idx ON requisitions (tenant_id, requester_id, created_at DESC);

-- Posted bills are frozen, as posted invoices are.
CREATE FUNCTION bill_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' AND (
       NEW.contact_id IS DISTINCT FROM OLD.contact_id OR NEW.total IS DISTINCT FROM OLD.total OR NEW.net_total IS DISTINCT FROM OLD.net_total
       OR NEW.vat_total IS DISTINCT FROM OLD.vat_total OR NEW.bill_date IS DISTINCT FROM OLD.bill_date OR NEW.number IS DISTINCT FROM OLD.number
       OR NEW.supplier_ref IS DISTINCT FROM OLD.supplier_ref
       OR NEW.entry_id IS DISTINCT FROM OLD.entry_id AND OLD.entry_id IS NOT NULL) THEN
    RAISE EXCEPTION 'A posted bill cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bill_freeze BEFORE UPDATE ON bills FOR EACH ROW EXECUTE FUNCTION bill_freeze();

CREATE FUNCTION bill_lines_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s TEXT;
BEGIN
  SELECT status INTO s FROM bills WHERE tenant_id = COALESCE(NEW.tenant_id, OLD.tenant_id) AND id = COALESCE(NEW.bill_id, OLD.bill_id);
  IF s IS NOT NULL AND s <> 'draft' THEN
    RAISE EXCEPTION 'The lines of a posted bill cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER bill_lines_freeze BEFORE INSERT OR UPDATE OR DELETE ON bill_lines FOR EACH ROW EXECUTE FUNCTION bill_lines_freeze();

CREATE FUNCTION bill_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'A posted bill cannot be deleted. Cancel it instead' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER bill_no_delete BEFORE DELETE ON bills FOR EACH ROW EXECUTE FUNCTION bill_no_delete();

-- A posted payment cannot be edited or deleted either.
CREATE FUNCTION supplier_payment_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN RAISE EXCEPTION 'A posted payment cannot be deleted' USING ERRCODE = 'check_violation'; END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'draft' AND (NEW.amount IS DISTINCT FROM OLD.amount OR NEW.contact_id IS DISTINCT FROM OLD.contact_id OR NEW.payment_date IS DISTINCT FROM OLD.payment_date
       OR NEW.number IS DISTINCT FROM OLD.number OR NEW.entry_id IS DISTINCT FROM OLD.entry_id OR NEW.status IS DISTINCT FROM OLD.status) THEN
    RAISE EXCEPTION 'A posted payment cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER supplier_payment_freeze BEFORE UPDATE OR DELETE ON supplier_payments FOR EACH ROW EXECUTE FUNCTION supplier_payment_freeze();

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['bills','bill_lines','supplier_payments','supplier_credit_notes','payables_allocations','requisitions']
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

GRANT SELECT, INSERT, UPDATE, DELETE ON bills, bill_lines, supplier_payments, supplier_credit_notes TO barakah_app;
GRANT SELECT, INSERT ON payables_allocations TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON requisitions TO barakah_app;
