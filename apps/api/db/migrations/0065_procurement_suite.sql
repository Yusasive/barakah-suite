-- Comprehensive PRD Section 7: Full Procurement Suite
-- RFQs, RFQ Quotes, Purchase Orders, Goods Receipts, Contracts, Evaluations & Sealed Bidding.

-- 1. RFQs & Quotes ----------------------------------------------------------------------------
CREATE TABLE procurement_rfqs (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  rfq_no            TEXT        NOT NULL,
  requisition_id    UUID,
  title             TEXT        NOT NULL,
  response_deadline DATE        NOT NULL,
  items             JSONB       NOT NULL DEFAULT '[]'::jsonb,
  invited_vendors   JSONB       NOT NULL DEFAULT '[]'::jsonb,
  terms             TEXT,
  status            TEXT        NOT NULL DEFAULT 'draft' CHECK (status IN (
                      'draft', 'invited', 'responded', 'evaluated', 'closed', 'cancelled'
                    )),
  created_by        UUID        REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, rfq_no)
);

ALTER TABLE procurement_rfqs ENABLE ROW LEVEL SECURITY;
ALTER TABLE procurement_rfqs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON procurement_rfqs FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON procurement_rfqs FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, UPDATE ON procurement_rfqs TO barakah_app;
GRANT SELECT ON procurement_rfqs TO barakah_platform;

CREATE TABLE procurement_rfq_quotes (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  rfq_id             UUID        NOT NULL,
  contact_id         UUID        NOT NULL,
  quoted_amount_kobo BIGINT      NOT NULL CHECK (quoted_amount_kobo >= 0),
  valid_until        DATE        NOT NULL,
  notes              TEXT,
  line_quotes        JSONB       NOT NULL DEFAULT '[]'::jsonb,
  status             TEXT        NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'selected', 'rejected')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES procurement_rfqs (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
);

ALTER TABLE procurement_rfq_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE procurement_rfq_quotes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON procurement_rfq_quotes FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON procurement_rfq_quotes FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, UPDATE ON procurement_rfq_quotes TO barakah_app;
GRANT SELECT ON procurement_rfq_quotes TO barakah_platform;

-- 2. Purchase Orders & Goods Receipts ---------------------------------------------------------
CREATE TABLE procurement_purchase_orders (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  po_no            TEXT        NOT NULL,
  rfq_id           UUID,
  requisition_id   UUID,
  contact_id       UUID        NOT NULL,
  order_date       DATE        NOT NULL,
  expected_date    DATE        NOT NULL,
  delivery_address TEXT,
  items            JSONB       NOT NULL DEFAULT '[]'::jsonb, -- [{description, itemId?, orderedQty, receivedQty, unitPriceKobo}]
  total_kobo       BIGINT      NOT NULL CHECK (total_kobo >= 0),
  terms            TEXT,
  status           TEXT        NOT NULL DEFAULT 'draft' CHECK (status IN (
                     'draft', 'pending_approval', 'approved', 'sent', 'partially_received', 'completed', 'cancelled'
                   )),
  created_by       UUID        REFERENCES users(id),
  approved_by      UUID        REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, po_no),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES procurement_rfqs (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
);

ALTER TABLE procurement_purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE procurement_purchase_orders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON procurement_purchase_orders FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON procurement_purchase_orders FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, UPDATE ON procurement_purchase_orders TO barakah_app;
GRANT SELECT ON procurement_purchase_orders TO barakah_platform;

CREATE TABLE procurement_goods_receipts (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  grn_no        TEXT        NOT NULL,
  po_id         UUID        NOT NULL,
  warehouse_id  UUID        NOT NULL,
  received_date DATE        NOT NULL,
  items         JSONB       NOT NULL DEFAULT '[]'::jsonb, -- [{lineIdx, description, receivedQty, acceptedQty, rejectedQty, condition}]
  notes         TEXT,
  received_by   UUID        REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, grn_no),
  FOREIGN KEY (tenant_id, po_id) REFERENCES procurement_purchase_orders (tenant_id, id)
);

ALTER TABLE procurement_goods_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE procurement_goods_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON procurement_goods_receipts FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON procurement_goods_receipts FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT ON procurement_goods_receipts TO barakah_app;
GRANT SELECT ON procurement_goods_receipts TO barakah_platform;

-- 3. Procurement Contracts, Evaluations & Sealed Bidding --------------------------------------
CREATE TABLE procurement_contracts (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contract_no   TEXT        NOT NULL,
  contact_id    UUID        NOT NULL,
  title         TEXT        NOT NULL,
  scope         TEXT        NOT NULL,
  value_kobo    BIGINT      NOT NULL CHECK (value_kobo >= 0),
  start_date    DATE        NOT NULL,
  end_date      DATE        NOT NULL,
  renewal_terms TEXT,
  owner_name    TEXT        NOT NULL,
  status        TEXT        NOT NULL DEFAULT 'draft' CHECK (status IN (
                  'draft', 'review', 'active', 'expired', 'terminated'
                )),
  created_by    UUID        REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, contract_no),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
);

ALTER TABLE procurement_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE procurement_contracts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON procurement_contracts FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON procurement_contracts FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, UPDATE ON procurement_contracts TO barakah_app;
GRANT SELECT ON procurement_contracts TO barakah_platform;

CREATE TABLE procurement_evaluations (
  id                   UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  rfq_id               UUID,
  contact_id           UUID         NOT NULL,
  evaluator_name       TEXT         NOT NULL,
  criteria_scores      JSONB        NOT NULL DEFAULT '[]'::jsonb, -- [{criterion, weightPct, score}]
  total_score          NUMERIC(5,2) NOT NULL CHECK (total_score >= 0 AND total_score <= 100),
  recommendation       TEXT         NOT NULL,
  conflict_declared    BOOLEAN      NOT NULL DEFAULT false,
  conflict_note        TEXT,
  evaluated_at         DATE         NOT NULL,
  created_by           UUID         REFERENCES users(id),
  created_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES procurement_rfqs (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
);

ALTER TABLE procurement_evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE procurement_evaluations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON procurement_evaluations FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON procurement_evaluations FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT ON procurement_evaluations TO barakah_app;
GRANT SELECT ON procurement_evaluations TO barakah_platform;

CREATE TABLE procurement_biddings (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  bid_no        TEXT        NOT NULL,
  title         TEXT        NOT NULL,
  description   TEXT        NOT NULL,
  deadline      TIMESTAMPTZ NOT NULL,
  status        TEXT        NOT NULL DEFAULT 'open' CHECK (status IN (
                  'draft', 'open', 'opened', 'evaluated', 'awarded', 'cancelled'
                )),
  submissions   JSONB       NOT NULL DEFAULT '[]'::jsonb, -- [{id, contactId, supplierName, amountKobo, proposal, submittedAt}]
  awarded_to_id UUID,
  opened_at     TIMESTAMPTZ,
  opened_by     UUID        REFERENCES users(id),
  created_by    UUID        REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, bid_no)
);

ALTER TABLE procurement_biddings ENABLE ROW LEVEL SECURITY;
ALTER TABLE procurement_biddings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON procurement_biddings FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON procurement_biddings FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, UPDATE ON procurement_biddings TO barakah_app;
GRANT SELECT ON procurement_biddings TO barakah_platform;
