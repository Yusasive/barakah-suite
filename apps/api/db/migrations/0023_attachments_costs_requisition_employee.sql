-- 1. Documents attached to records (invoices, bills, requisitions, and later HR and payroll records).
--    Kept in the database for now (at most 5 MB each, checked by content), under the same row rules as everything else.
CREATE TABLE attachments (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  entity_type   TEXT NOT NULL CHECK (entity_type ~ '^[a-z_]{2,40}$'),
  entity_id     UUID NOT NULL,
  file_name     TEXT NOT NULL,
  mime          TEXT NOT NULL,
  size_bytes    INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
  content       BYTEA NOT NULL,
  uploaded_by   UUID REFERENCES users(id),
  uploaded_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX attachments_entity_idx ON attachments (tenant_id, entity_type, entity_id, uploaded_at);
ALTER TABLE attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE attachments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON attachments FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, DELETE ON attachments TO barakah_app;

-- 2. A requisition can be made for an employee other than the person typing it in.
ALTER TABLE requisitions ADD COLUMN requested_for_id UUID REFERENCES users(id);

-- 3. What the goods on a sale cost, copied when the line is written (from the item with the same name, if it has a cost price),
--    so profit per item stays true even when the item's cost changes later.
ALTER TABLE sales_invoice_lines ADD COLUMN item_id UUID, ADD COLUMN unit_cost BIGINT CHECK (unit_cost IS NULL OR unit_cost >= 0);
