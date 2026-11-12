-- The price list: products and services a business sells, to pick from when writing an invoice (ACC items).
-- Invoice lines copy the description, price and VAT rate they need and do not point back here, so editing or retiring an
-- item can never change a document already written. Stock levels belong to the inventory module and extend this table later.
CREATE TABLE items (
  id           UUID PRIMARY KEY,
  tenant_id    UUID NOT NULL REFERENCES tenants(id),
  name         TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 200),
  description  TEXT,
  sku          TEXT,
  unit         TEXT,
  unit_price   BIGINT NOT NULL CHECK (unit_price >= 0),
  tax_rate_bp  INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bp BETWEEN 0 AND 10000),
  is_active    BOOLEAN NOT NULL DEFAULT true,
  created_by   UUID REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- two live items cannot share a name (ignoring case), so the picker is never ambiguous
CREATE UNIQUE INDEX items_name_live ON items (tenant_id, lower(btrim(name))) WHERE is_active;
CREATE INDEX items_tenant_idx ON items (tenant_id, is_active, lower(name));

ALTER TABLE items ENABLE ROW LEVEL SECURITY;
ALTER TABLE items FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON items FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON items FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON items TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON items TO barakah_app;

-- Existing roles get the new permission wherever they already hold the matching one for contacts (read, create, edit, delete, export).
INSERT INTO role_permissions (tenant_id, role_id, permission)
SELECT tenant_id, role_id, replace(permission, 'accounting:contact:', 'accounting:item:')
  FROM role_permissions
 WHERE permission IN ('accounting:contact:read','accounting:contact:create','accounting:contact:edit','accounting:contact:delete','accounting:contact:export')
ON CONFLICT DO NOTHING;
