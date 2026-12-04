-- Milestone 5 Slices 4 & 5 (M5-S4 remaining + M5-S5):
-- Independent Vendor Subscriptions (with ERP 20% loyalty discount & 7-day grace),
-- ERP Inventory -> Vendor auto-sync (`publish_to_vendor_network`),
-- Transaction-verified 5-criterion reviews, complaints investigation, badges & ranking weights.

-- 1. ERP Inventory publishing flag + Vendor profile extensions --------------------------------
ALTER TABLE items
  ADD COLUMN IF NOT EXISTS publish_to_vendor_network BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE vendor_profiles
  ADD COLUMN IF NOT EXISTS badges TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS vendor_only BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS grace_ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS erp_discount_applied BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE vendor_products
  ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS vendor_products_inventory_item_uidx
  ON vendor_products (tenant_id, inventory_item_id)
  WHERE inventory_item_id IS NOT NULL;

-- 2. Independent Vendor Subscription Plans (platform-wide) ------------------------------------
CREATE TABLE vendor_subscription_plans (
  tier               TEXT        PRIMARY KEY CHECK (tier IN ('basic', 'standard', 'premium')),
  name               TEXT        NOT NULL,
  monthly_price_kobo BIGINT      NOT NULL CHECK (monthly_price_kobo >= 0),
  max_products       INTEGER     NOT NULL CHECK (max_products > 0),
  erp_discount_bps   INTEGER     NOT NULL DEFAULT 2000 CHECK (erp_discount_bps BETWEEN 0 AND 5000),
  grace_period_days  INTEGER     NOT NULL DEFAULT 7 CHECK (grace_period_days BETWEEN 0 AND 30),
  features           JSONB       NOT NULL DEFAULT '{}'::jsonb,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT ON vendor_subscription_plans TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON vendor_subscription_plans TO barakah_platform;

INSERT INTO vendor_subscription_plans (tier, name, monthly_price_kobo, max_products, erp_discount_bps, grace_period_days, features)
VALUES
  ('basic', 'Basic Vendor', 280000, 50, 2000, 7, '{"imagesPerItem":3,"priorityPlacement":false}'::jsonb),
  ('standard', 'Standard Vendor', 700000, 250, 2000, 7, '{"bulkUpload":true,"analytics":true}'::jsonb),
  ('premium', 'Premium Vendor', 1400000, 1000, 2000, 7, '{"featuredEligible":true,"detailedAnalytics":true}'::jsonb)
ON CONFLICT (tier) DO NOTHING;

-- 3. Per-Tenant Vendor Subscriptions ("One organisation, two subscriptions") ------------------
CREATE TABLE vendor_subscriptions (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID        NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  tier                 TEXT        NOT NULL REFERENCES vendor_subscription_plans(tier),
  status               TEXT        NOT NULL DEFAULT 'active' CHECK (status IN (
                         'inactive', 'active', 'grace', 'expired', 'suspended'
                       )),
  base_price_kobo      BIGINT      NOT NULL CHECK (base_price_kobo >= 0),
  discount_bps         INTEGER     NOT NULL DEFAULT 0 CHECK (discount_bps BETWEEN 0 AND 5000),
  net_price_kobo       BIGINT      NOT NULL CHECK (net_price_kobo >= 0),
  current_period_start TIMESTAMPTZ NOT NULL DEFAULT now(),
  current_period_end   TIMESTAMPTZ NOT NULL,
  grace_ends_at        TIMESTAMPTZ,
  auto_renew           BOOLEAN     NOT NULL DEFAULT true,
  last_payment_ref     TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

ALTER TABLE vendor_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendor_subscriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vendor_subscriptions FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON vendor_subscriptions FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON vendor_subscriptions TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON vendor_subscriptions TO barakah_platform;

-- 4. Configurable Vendor Ranking Weights & Commercial Rules (platform-wide singleton) ---------
CREATE TABLE vendor_ranking_config (
  id                       INTEGER     PRIMARY KEY CHECK (id = 1),
  relevance_weight         INTEGER     NOT NULL DEFAULT 40 CHECK (relevance_weight BETWEEN 0 AND 100),
  rating_weight            INTEGER     NOT NULL DEFAULT 25 CHECK (rating_weight BETWEEN 0 AND 100),
  response_weight          INTEGER     NOT NULL DEFAULT 15 CHECK (response_weight BETWEEN 0 AND 100),
  reliability_weight       INTEGER     NOT NULL DEFAULT 10 CHECK (reliability_weight BETWEEN 0 AND 100),
  tier_weight              INTEGER     NOT NULL DEFAULT 10 CHECK (tier_weight BETWEEN 0 AND 100),
  erp_loyalty_discount_bps INTEGER     NOT NULL DEFAULT 2000 CHECK (erp_loyalty_discount_bps BETWEEN 0 AND 5000),
  grace_period_days        INTEGER     NOT NULL DEFAULT 7 CHECK (grace_period_days BETWEEN 0 AND 30),
  updated_by               UUID        REFERENCES platform_users(id),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (relevance_weight + rating_weight + response_weight + reliability_weight + tier_weight = 100)
);

GRANT SELECT ON vendor_ranking_config TO barakah_app;
GRANT SELECT, UPDATE ON vendor_ranking_config TO barakah_platform;

INSERT INTO vendor_ranking_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 5. Transaction-Verified 5-Criterion Vendor Reviews (no vendor deletion) ---------------------
CREATE TABLE vendor_reviews (
  id                  UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  vendor_id           UUID          NOT NULL REFERENCES vendor_profiles(id) ON DELETE CASCADE,
  vendor_tenant_id    UUID          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source_type         TEXT          NOT NULL CHECK (source_type IN ('bill', 'receipt', 'quotation')),
  source_id           UUID          NOT NULL,
  product_quality     INTEGER       NOT NULL CHECK (product_quality BETWEEN 1 AND 5),
  delivery_timeliness INTEGER       NOT NULL CHECK (delivery_timeliness BETWEEN 1 AND 5),
  pricing_fairness    INTEGER       NOT NULL CHECK (pricing_fairness BETWEEN 1 AND 5),
  communication       INTEGER       NOT NULL CHECK (communication BETWEEN 1 AND 5),
  order_accuracy      INTEGER       NOT NULL CHECK (order_accuracy BETWEEN 1 AND 5),
  overall_rating      NUMERIC(3, 2) NOT NULL CHECK (overall_rating >= 1 AND overall_rating <= 5),
  comment             TEXT          NOT NULL,
  status              TEXT          NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'hidden')),
  moderation_reason   TEXT,
  moderated_by        UUID          REFERENCES platform_users(id),
  moderated_at        TIMESTAMPTZ,
  created_by          UUID          REFERENCES users(id),
  created_at          TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CHECK (tenant_id <> vendor_tenant_id),
  UNIQUE (tenant_id, source_type, source_id),
  UNIQUE (tenant_id, id)
);
CREATE INDEX vendor_reviews_vendor_idx ON vendor_reviews (vendor_id, status, created_at DESC);

ALTER TABLE vendor_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendor_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vendor_reviews FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY directory_read_reviews ON vendor_reviews FOR SELECT TO barakah_app
  USING (status = 'published');
CREATE POLICY platform_all ON vendor_reviews FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON vendor_reviews TO barakah_app;
GRANT SELECT, UPDATE ON vendor_reviews TO barakah_platform;

-- 6. Vendor Complaints & Investigation Workflow -----------------------------------------------
CREATE TABLE vendor_complaints (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  vendor_id          UUID        NOT NULL REFERENCES vendor_profiles(id) ON DELETE CASCADE,
  vendor_tenant_id   UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  category           TEXT        NOT NULL CHECK (category IN (
                       'non_delivery',
                       'quality_mismatch',
                       'pricing_dispute',
                       'unresponsive',
                       'misrepresentation',
                       'other'
                     )),
  description        TEXT        NOT NULL,
  evidence_reference TEXT,
  status             TEXT        NOT NULL DEFAULT 'open' CHECK (status IN (
                       'open', 'investigating', 'resolved', 'dismissed'
                     )),
  resolution_note    TEXT,
  action_taken       TEXT        DEFAULT 'none',
  raised_by          UUID        REFERENCES users(id),
  reviewed_by        UUID        REFERENCES platform_users(id),
  reviewed_at        TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (tenant_id <> vendor_tenant_id),
  UNIQUE (tenant_id, id)
);
CREATE INDEX vendor_complaints_status_idx ON vendor_complaints (status, created_at ASC);

ALTER TABLE vendor_complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendor_complaints FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vendor_complaints FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON vendor_complaints FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON vendor_complaints TO barakah_app;
GRANT SELECT, UPDATE ON vendor_complaints TO barakah_platform;
