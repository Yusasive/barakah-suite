-- Quick sale (ACC-044) and waybills (ACC-049).

-- A quick sale is an invoice issued and paid in one step, to a named customer or to the company's "walk-in" customer.
ALTER TABLE contacts ADD COLUMN is_walk_in BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX contacts_one_walk_in_idx ON contacts (tenant_id) WHERE is_walk_in;
ALTER TABLE sales_invoices ADD COLUMN source TEXT NOT NULL DEFAULT 'invoice' CHECK (source IN ('invoice','quick_sale'));
CREATE INDEX sales_invoices_quick_idx ON sales_invoices (tenant_id, issue_date) WHERE source = 'quick_sale';
ALTER TABLE sales_invoice_lines ADD CONSTRAINT sales_invoice_lines_tenant_id_key UNIQUE (tenant_id, id);

CREATE TABLE waybills (
  id               UUID PRIMARY KEY,
  tenant_id        UUID NOT NULL REFERENCES tenants(id),
  number           TEXT,                                  -- WB-00001, taken at dispatch
  invoice_id       UUID,
  contact_id       UUID,
  branch_id        UUID,
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','dispatched','partially_delivered','delivered','cancelled')),
  dispatch_date    DATE,
  delivery_address TEXT,
  vehicle          TEXT,
  driver           TEXT,
  receiver_name    TEXT,
  receiver_phone   TEXT,
  received_at      TIMESTAMPTZ,
  notes            TEXT,
  cancel_reason    TEXT,
  created_by       UUID REFERENCES users(id),
  dispatched_by    UUID REFERENCES users(id),
  version          INTEGER NOT NULL DEFAULT 1,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (invoice_id IS NOT NULL OR contact_id IS NOT NULL),   -- stand-alone means for a named customer
  CHECK ((status = 'draft') = (number IS NULL) OR status = 'cancelled'),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES sales_invoices (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
);
CREATE UNIQUE INDEX waybills_number_idx ON waybills (tenant_id, number) WHERE number IS NOT NULL;
CREATE INDEX waybills_invoice_idx ON waybills (tenant_id, invoice_id) WHERE invoice_id IS NOT NULL;

CREATE TABLE waybill_lines (
  id              UUID PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id),
  waybill_id      UUID NOT NULL,
  line_no         INTEGER NOT NULL CHECK (line_no > 0),
  invoice_line_id UUID,
  description     TEXT NOT NULL CHECK (length(btrim(description)) > 0),
  quantity_milli  BIGINT NOT NULL CHECK (quantity_milli > 0),        -- what was sent
  delivered_milli BIGINT CHECK (delivered_milli >= 0),               -- what the receiver confirmed
  CHECK (delivered_milli IS NULL OR delivered_milli <= quantity_milli),
  UNIQUE (waybill_id, line_no),
  FOREIGN KEY (tenant_id, waybill_id) REFERENCES waybills (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, invoice_line_id) REFERENCES sales_invoice_lines (tenant_id, id)
);

-- Once dispatched, what was sent is a record. Only the delivered quantity may be filled in, by confirming delivery.
CREATE FUNCTION waybill_lines_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s TEXT;
BEGIN
  SELECT status INTO s FROM waybills WHERE tenant_id = COALESCE(NEW.tenant_id, OLD.tenant_id) AND id = COALESCE(NEW.waybill_id, OLD.waybill_id);
  IF s IS NULL OR s = 'draft' THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE' AND NEW.waybill_id = OLD.waybill_id AND NEW.line_no = OLD.line_no AND NEW.description = OLD.description
     AND NEW.quantity_milli = OLD.quantity_milli AND NEW.invoice_line_id IS NOT DISTINCT FROM OLD.invoice_line_id THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'The lines of a dispatched waybill cannot be changed' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER waybill_lines_freeze BEFORE INSERT OR UPDATE OR DELETE ON waybill_lines FOR EACH ROW EXECUTE FUNCTION waybill_lines_freeze();

CREATE FUNCTION waybill_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN RAISE EXCEPTION 'A dispatched waybill cannot be deleted. Cancel it instead' USING ERRCODE = 'check_violation'; END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'draft' AND (NEW.number IS DISTINCT FROM OLD.number OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id OR NEW.contact_id IS DISTINCT FROM OLD.contact_id) THEN
    RAISE EXCEPTION 'A dispatched waybill cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER waybill_guard BEFORE UPDATE OR DELETE ON waybills FOR EACH ROW EXECUTE FUNCTION waybill_guard();

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['waybills','waybill_lines']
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
GRANT SELECT, INSERT, UPDATE, DELETE ON waybills, waybill_lines TO barakah_app;
