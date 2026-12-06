-- A business's own payment methods (settings gap). Each is a name the business chooses, working like one of the
-- built-in kinds, which decides where the money is posted (cash to the cash account, the rest to a bank account).
CREATE TABLE payment_methods (
  id          UUID        PRIMARY KEY,
  tenant_id   UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name        TEXT        NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  kind        TEXT        NOT NULL CHECK (kind IN ('cash', 'bank_transfer', 'cheque', 'card', 'pos', 'mobile_money')),
  description TEXT        CHECK (length(description) <= 200),
  is_active   BOOLEAN     NOT NULL DEFAULT true,
  is_default  BOOLEAN     NOT NULL DEFAULT false,
  sort_order  INT         NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (NOT is_default OR is_active)
);
CREATE UNIQUE INDEX payment_methods_name_idx ON payment_methods (tenant_id, lower(name));
CREATE UNIQUE INDEX payment_methods_one_default_idx ON payment_methods (tenant_id) WHERE is_default;

ALTER TABLE payment_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_methods FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payment_methods FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON payment_methods FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON payment_methods TO barakah_app;
GRANT SELECT ON payment_methods TO barakah_platform;

-- each payment remembers the method chosen, and its name at the time
ALTER TABLE receipts
  ADD COLUMN IF NOT EXISTS payment_method_id UUID REFERENCES payment_methods(id),
  ADD COLUMN IF NOT EXISTS method_name TEXT;
ALTER TABLE supplier_payments
  ADD COLUMN IF NOT EXISTS payment_method_id UUID REFERENCES payment_methods(id),
  ADD COLUMN IF NOT EXISTS method_name TEXT;
ALTER TABLE expense_claims
  ADD COLUMN IF NOT EXISTS payment_method_id UUID REFERENCES payment_methods(id),
  ADD COLUMN IF NOT EXISTS method_name TEXT;
