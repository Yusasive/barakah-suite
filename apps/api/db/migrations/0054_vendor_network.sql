-- Milestone 5 Slice 4 (M5-S4): Barakah Vendor Network ("One organisation, two subscriptions")
-- Verified B2B vendor directory, catalogue & ERP Inventory publishing, quotations, and deduplicated Add-to-Suppliers.

-- 1. Vendor Profiles (1:1 with tenants — reuses organisation ID & approved KYC) --------------
CREATE TABLE vendor_profiles (
  id                     UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              UUID          NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  vendor_code            TEXT          NOT NULL UNIQUE,
  trading_name           TEXT          NOT NULL CHECK (char_length(btrim(trading_name)) BETWEEN 2 AND 200),
  business_type          TEXT          NOT NULL DEFAULT 'wholesaler' CHECK (business_type IN (
                           'manufacturer', 'wholesaler', 'distributor', 'retailer', 'service_provider'
                         )),
  category               TEXT          NOT NULL CHECK (char_length(btrim(category)) BETWEEN 2 AND 100),
  description            TEXT,
  contact_phone          TEXT,
  whatsapp_phone         TEXT,
  contact_email          TEXT,
  website                TEXT,
  state                  TEXT,
  lga                    TEXT,
  address                TEXT,
  delivery_policy        TEXT,
  return_policy          TEXT,
  stock_source           TEXT          NOT NULL DEFAULT 'erp_inventory' CHECK (stock_source IN ('erp_inventory', 'manual')),
  tier                   TEXT          NOT NULL DEFAULT 'basic' CHECK (tier IN ('basic', 'standard', 'premium')),
  subscription_status    TEXT          NOT NULL DEFAULT 'active' CHECK (subscription_status IN (
                           'inactive', 'active', 'grace', 'expired', 'suspended'
                         )),
  subscription_ends_at   TIMESTAMPTZ,
  verification_status    TEXT          NOT NULL DEFAULT 'pending' CHECK (verification_status IN (
                           'pending', 'approved', 'rejected', 'revoked'
                         )),
  compliance_restricted  BOOLEAN       NOT NULL DEFAULT false,
  restriction_reason     TEXT,
  published              BOOLEAN       NOT NULL DEFAULT false,
  featured               BOOLEAN       NOT NULL DEFAULT false,
  rating_avg             NUMERIC(3, 2) NOT NULL DEFAULT 0,
  review_count           INTEGER       NOT NULL DEFAULT 0,
  profile_views          INTEGER       NOT NULL DEFAULT 0,
  created_by             UUID          REFERENCES users(id),
  created_at             TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ   NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX vendor_profiles_discovery_idx
  ON vendor_profiles (published, verification_status, subscription_status, compliance_restricted, category);

ALTER TABLE vendor_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendor_profiles FORCE ROW LEVEL SECURITY;
-- Owner tenant can read/write its own vendor profile
CREATE POLICY tenant_own_vendor ON vendor_profiles FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
-- Any signed-in ERP tenant can discover strictly eligible, published vendors
CREATE POLICY directory_read_visible ON vendor_profiles FOR SELECT TO barakah_app
  USING (
    published = true
    AND verification_status = 'approved'
    AND subscription_status IN ('active', 'grace')
    AND compliance_restricted = false
  );
CREATE POLICY platform_all_vendors ON vendor_profiles FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON vendor_profiles TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON vendor_profiles TO barakah_platform;

-- 2. Vendor Products (standalone or linked to ERP inventory items; never exposes cost/margin) -
CREATE TABLE vendor_products (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  vendor_id           UUID        NOT NULL,
  inventory_item_id   UUID,
  sku                 TEXT        NOT NULL CHECK (char_length(btrim(sku)) BETWEEN 1 AND 64),
  name                TEXT        NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 200),
  category            TEXT        NOT NULL CHECK (char_length(btrim(category)) BETWEEN 2 AND 100),
  description         TEXT,
  pricing_mode        TEXT        NOT NULL DEFAULT 'fixed' CHECK (pricing_mode IN ('fixed', 'range', 'quote')),
  unit_price          BIGINT      CHECK (unit_price IS NULL OR unit_price >= 0),
  price_max           BIGINT      CHECK (price_max IS NULL OR price_max >= 0),
  currency            CHAR(3)     NOT NULL DEFAULT 'NGN',
  min_order_qty       INTEGER     NOT NULL DEFAULT 1 CHECK (min_order_qty >= 1),
  unit_label          TEXT        NOT NULL DEFAULT 'unit',
  available_qty       INTEGER     NOT NULL DEFAULT 0 CHECK (available_qty >= 0),
  is_service          BOOLEAN     NOT NULL DEFAULT false,
  sync_from_inventory BOOLEAN     NOT NULL DEFAULT false,
  status              TEXT        NOT NULL DEFAULT 'published' CHECK (status IN (
                        'draft', 'published', 'hidden', 'archived'
                      )),
  restricted          BOOLEAN     NOT NULL DEFAULT false,
  stock_updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (vendor_id, sku),
  FOREIGN KEY (tenant_id, vendor_id) REFERENCES vendor_profiles(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX vendor_products_visible_idx ON vendor_products (vendor_id, status, restricted, available_qty);

ALTER TABLE vendor_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendor_products FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_own_products ON vendor_products FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY directory_read_products ON vendor_products FOR SELECT TO barakah_app
  USING (
    status = 'published'
    AND restricted = false
    AND (is_service = true OR available_qty > 0)
  );
CREATE POLICY platform_all_products ON vendor_products FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON vendor_products TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON vendor_products TO barakah_platform;

-- 3. Quotation Requests / Enquiries -----------------------------------------------------------
CREATE TABLE vendor_enquiries (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_tenant_id   UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  vendor_tenant_id  UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  vendor_id         UUID        NOT NULL,
  product_id        UUID,
  buyer_name        TEXT        NOT NULL,
  buyer_contact     TEXT,
  quantity          INTEGER     NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  delivery_location TEXT,
  message           TEXT        NOT NULL CHECK (char_length(btrim(message)) BETWEEN 4 AND 1000),
  quoted_amount     BIGINT,
  vendor_reply      TEXT,
  status            TEXT        NOT NULL DEFAULT 'new' CHECK (status IN (
                      'new', 'viewed', 'responded', 'accepted', 'declined', 'closed'
                    )),
  created_by        UUID        REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX vendor_enquiries_vendor_idx ON vendor_enquiries (vendor_tenant_id, status, created_at DESC);
CREATE INDEX vendor_enquiries_buyer_idx ON vendor_enquiries (buyer_tenant_id, created_at DESC);

ALTER TABLE vendor_enquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendor_enquiries FORCE ROW LEVEL SECURITY;
CREATE POLICY buyer_or_vendor_enquiries ON vendor_enquiries FOR ALL TO barakah_app
  USING (
    buyer_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    OR vendor_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    buyer_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    OR vendor_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );
CREATE POLICY platform_read_enquiries ON vendor_enquiries FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, UPDATE ON vendor_enquiries TO barakah_app;
GRANT SELECT ON vendor_enquiries TO barakah_platform;

-- 4. Deduplicated Add-to-Suppliers Links ------------------------------------------------------
CREATE TABLE vendor_supplier_links (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  vendor_id   UUID        NOT NULL,
  contact_id  UUID        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, vendor_id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE vendor_supplier_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendor_supplier_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_own_links ON vendor_supplier_links FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read_links ON vendor_supplier_links FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, DELETE ON vendor_supplier_links TO barakah_app;
GRANT SELECT ON vendor_supplier_links TO barakah_platform;
