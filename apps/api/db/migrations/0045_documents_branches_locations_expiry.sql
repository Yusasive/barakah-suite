-- Business documents, branches, customer locations and dated consumables.

-- 1. Who made the sale, on the invoice itself (receipts already carry it). Feeds "Sales by sales person".
ALTER TABLE sales_invoices ADD COLUMN sales_person_id UUID REFERENCES users(id);
CREATE INDEX sales_invoices_sales_person_idx
  ON sales_invoices (tenant_id, sales_person_id, issue_date)
  WHERE sales_person_id IS NOT NULL;
CREATE INDEX receipts_sales_person_idx
  ON receipts (tenant_id, sales_person_id, received_date)
  WHERE sales_person_id IS NOT NULL;

CREATE TABLE contact_locations (
  id             UUID PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id),
  contact_id     UUID NOT NULL,
  label          TEXT NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 120),
  address        TEXT,
  phone          TEXT,
  contact_person TEXT,
  is_active      BOOLEAN NOT NULL DEFAULT true,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
);
CREATE INDEX contact_locations_contact_idx ON contact_locations (tenant_id, contact_id);
CREATE UNIQUE INDEX contact_locations_label_idx
  ON contact_locations (tenant_id, contact_id, lower(btrim(label)))
  WHERE is_active;

ALTER TABLE contact_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE contact_locations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON contact_locations FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON contact_locations FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON contact_locations TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON contact_locations TO barakah_app;

ALTER TABLE sales_invoices ADD COLUMN location_id UUID;
ALTER TABLE sales_invoices
  ADD CONSTRAINT sales_invoices_location_fk
    FOREIGN KEY (tenant_id, location_id) REFERENCES contact_locations (tenant_id, id);
ALTER TABLE waybills ADD COLUMN location_id UUID;
ALTER TABLE waybills
  ADD CONSTRAINT waybills_location_fk
    FOREIGN KEY (tenant_id, location_id) REFERENCES contact_locations (tenant_id, id);

ALTER TABLE branches
  ADD COLUMN address         TEXT,
  ADD COLUMN phone           TEXT,
  ADD COLUMN email           TEXT,
  ADD COLUMN bank_account_id UUID,
  ADD COLUMN invoice_prefix  TEXT CHECK (invoice_prefix IS NULL OR invoice_prefix ~ '^[A-Z0-9][A-Z0-9-]{0,9}$');
CREATE UNIQUE INDEX branches_invoice_prefix_idx
  ON branches (tenant_id, invoice_prefix)
  WHERE invoice_prefix IS NOT NULL;

ALTER TABLE tenant_settings ADD COLUMN document_settings JSONB NOT NULL DEFAULT '{}';

UPDATE items SET track_stock = true WHERE item_type = 'consumable' AND NOT track_stock;
ALTER TABLE stock_entry_lines
  ADD COLUMN manufacture_date DATE,
  ADD COLUMN expiry_date      DATE,
  ADD CONSTRAINT stock_entry_lines_dates_check
    CHECK (expiry_date IS NULL OR manufacture_date IS NULL OR expiry_date >= manufacture_date);
CREATE INDEX stock_entry_lines_expiry_idx
  ON stock_entry_lines (tenant_id, expiry_date)
  WHERE expiry_date IS NOT NULL;
