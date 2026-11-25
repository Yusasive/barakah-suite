-- Milestone 4 Slice 1: Inventory (PRD INV-001 to INV-014, TRD 7.2).
-- Extends the existing items and stock_movements tables with item groups, units of measure
-- (with conversions), warehouses, weighted-average stock_balances, and numbered stock_entries.

-- Ensure items has a composite unique key so inventory child tables enforce tenant-safe FKs.
ALTER TABLE items ADD CONSTRAINT items_tenant_id_id_key UNIQUE (tenant_id, id);

-- 1. Item groups ------------------------------------------------------------
CREATE TABLE item_groups (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  name        TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  description TEXT,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX item_groups_name_live ON item_groups (tenant_id, lower(btrim(name))) WHERE is_active;

ALTER TABLE item_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE item_groups FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON item_groups FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON item_groups FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON item_groups TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON item_groups TO barakah_app;

-- 2. Units of measure & conversions -----------------------------------------
CREATE TABLE uoms (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  name        TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  symbol      TEXT NOT NULL CHECK (char_length(btrim(symbol)) BETWEEN 1 AND 20),
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX uoms_name_live ON uoms (tenant_id, lower(btrim(name))) WHERE is_active;

ALTER TABLE uoms ENABLE ROW LEVEL SECURITY;
ALTER TABLE uoms FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON uoms FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON uoms FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON uoms TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON uoms TO barakah_app;

CREATE TABLE uom_conversions (
  id           UUID PRIMARY KEY,
  tenant_id    UUID NOT NULL REFERENCES tenants(id),
  item_id      UUID,
  from_uom_id  UUID NOT NULL,
  to_uom_id    UUID NOT NULL,
  -- How many to_uom units equal 1 from_uom unit, in thousandths (e.g. 1 carton = 12 pieces => 12000).
  factor_milli BIGINT NOT NULL CHECK (factor_milli > 0),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (from_uom_id <> to_uom_id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES items (tenant_id, id),
  FOREIGN KEY (tenant_id, from_uom_id) REFERENCES uoms (tenant_id, id),
  FOREIGN KEY (tenant_id, to_uom_id) REFERENCES uoms (tenant_id, id)
);
CREATE UNIQUE INDEX uom_conversions_uniq
  ON uom_conversions (tenant_id, COALESCE(item_id, '00000000-0000-0000-0000-000000000000'::uuid), from_uom_id, to_uom_id);

ALTER TABLE uom_conversions ENABLE ROW LEVEL SECURITY;
ALTER TABLE uom_conversions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON uom_conversions FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON uom_conversions FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON uom_conversions TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON uom_conversions TO barakah_app;

-- 3. Warehouses -------------------------------------------------------------
CREATE TABLE warehouses (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  branch_id   UUID REFERENCES branches(id),
  code        TEXT NOT NULL CHECK (char_length(btrim(code)) BETWEEN 1 AND 30),
  name        TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  address     TEXT,
  is_default  BOOLEAN NOT NULL DEFAULT false,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX warehouses_code_live ON warehouses (tenant_id, lower(btrim(code))) WHERE is_active;
CREATE UNIQUE INDEX warehouses_name_live ON warehouses (tenant_id, lower(btrim(name))) WHERE is_active;
CREATE UNIQUE INDEX warehouses_one_default ON warehouses (tenant_id) WHERE is_default AND is_active;

ALTER TABLE warehouses ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouses FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON warehouses FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON warehouses FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON warehouses TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON warehouses TO barakah_app;

-- 4. Extend items -----------------------------------------------------------
ALTER TABLE items
  ADD COLUMN item_type TEXT NOT NULL DEFAULT 'service'
    CHECK (item_type IN ('stock', 'service', 'consumable')),
  ADD COLUMN item_group_id UUID,
  ADD COLUMN uom_id UUID,
  ADD COLUMN reorder_level_milli BIGINT NOT NULL DEFAULT 0 CHECK (reorder_level_milli >= 0);

UPDATE items SET item_type = CASE WHEN track_stock THEN 'stock' ELSE 'service' END;

ALTER TABLE items
  ADD CONSTRAINT items_group_fk FOREIGN KEY (tenant_id, item_group_id) REFERENCES item_groups (tenant_id, id),
  ADD CONSTRAINT items_uom_fk   FOREIGN KEY (tenant_id, uom_id)        REFERENCES uoms (tenant_id, id);

CREATE UNIQUE INDEX items_sku_live
  ON items (tenant_id, lower(btrim(sku)))
  WHERE is_active AND sku IS NOT NULL AND btrim(sku) <> '';

-- 5. Stock balances (weighted average cost per item per warehouse) ----------
CREATE TABLE stock_balances (
  tenant_id      UUID NOT NULL REFERENCES tenants(id),
  item_id        UUID NOT NULL,
  warehouse_id   UUID NOT NULL,
  quantity_milli BIGINT NOT NULL DEFAULT 0,
  avg_cost       BIGINT NOT NULL DEFAULT 0 CHECK (avg_cost >= 0),
  value          BIGINT NOT NULL DEFAULT 0,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, item_id, warehouse_id),
  FOREIGN KEY (tenant_id, item_id)      REFERENCES items (tenant_id, id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id)
);

ALTER TABLE stock_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_balances FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_balances FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON stock_balances FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON stock_balances TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON stock_balances TO barakah_app;

-- 6. Extend stock_movements for warehouse, valuation & running balance ------
ALTER TABLE stock_movements
  ADD COLUMN warehouse_id      UUID,
  ADD COLUMN unit_cost         BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN value             BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN balance_qty_milli BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN entry_id          UUID;

ALTER TABLE stock_movements
  ADD CONSTRAINT stock_movements_warehouse_fk
    FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id);

-- Expand movement kinds to cover full inventory stock entries.
ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS stock_movements_kind_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_kind_check
  CHECK (kind IN (
    'purchase','sale','sale_return','purchase_return','adjustment','cancellation',
    'receipt','issue','transfer_in','transfer_out','opening'
  ));

CREATE INDEX stock_movements_wh_idx
  ON stock_movements (tenant_id, warehouse_id, item_id, movement_date DESC, created_at DESC);

-- 7. Numbered stock entries (receipt, issue, transfer, adjustment, opening) -
CREATE TABLE stock_entries (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id),
  number            TEXT NOT NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('receipt','issue','transfer','adjustment','opening')),
  entry_date        DATE NOT NULL,
  warehouse_id      UUID NOT NULL,
  to_warehouse_id   UUID,
  contra_account_id UUID,
  journal_entry_id  UUID,
  reference         TEXT,
  note              TEXT,
  created_by        UUID REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, number),
  CHECK ((kind = 'transfer' AND to_warehouse_id IS NOT NULL AND to_warehouse_id <> warehouse_id)
      OR (kind <> 'transfer' AND to_warehouse_id IS NULL)),
  FOREIGN KEY (tenant_id, warehouse_id)      REFERENCES warehouses (tenant_id, id),
  FOREIGN KEY (tenant_id, to_warehouse_id)   REFERENCES warehouses (tenant_id, id),
  FOREIGN KEY (tenant_id, contra_account_id) REFERENCES accounts (tenant_id, id)
);
CREATE INDEX stock_entries_tenant_date_idx ON stock_entries (tenant_id, entry_date DESC, created_at DESC);

ALTER TABLE stock_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_entries FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON stock_entries FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON stock_entries TO barakah_platform;
GRANT SELECT, INSERT ON stock_entries TO barakah_app;

CREATE TABLE stock_entry_lines (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id),
  stock_entry_id    UUID NOT NULL,
  line_no           SMALLINT NOT NULL,
  item_id           UUID NOT NULL,
  uom_id            UUID,
  quantity_milli    BIGINT NOT NULL CHECK (quantity_milli <> 0),
  base_quantity_milli BIGINT NOT NULL CHECK (base_quantity_milli <> 0),
  unit_cost         BIGINT NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  value             BIGINT NOT NULL DEFAULT 0,
  note              TEXT,
  UNIQUE (stock_entry_id, line_no),
  FOREIGN KEY (tenant_id, stock_entry_id) REFERENCES stock_entries (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, item_id)        REFERENCES items (tenant_id, id),
  FOREIGN KEY (tenant_id, uom_id)         REFERENCES uoms (tenant_id, id)
);

ALTER TABLE stock_entry_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_entry_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_entry_lines FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON stock_entry_lines FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON stock_entry_lines TO barakah_platform;
GRANT SELECT, INSERT ON stock_entry_lines TO barakah_app;

-- 8. Optional warehouse on sales invoices and bills -------------------------
ALTER TABLE sales_invoices ADD COLUMN warehouse_id UUID;
ALTER TABLE sales_invoices
  ADD CONSTRAINT sales_invoices_warehouse_fk
    FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id);

ALTER TABLE bills ADD COLUMN warehouse_id UUID;
ALTER TABLE bills
  ADD CONSTRAINT bills_warehouse_fk
    FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id);

-- 9. Backfill default warehouse, stock_entry sequence, and existing balances
INSERT INTO warehouses (id, tenant_id, code, name, is_default, is_active)
SELECT gen_random_uuid(), t.id, 'MAIN', 'Main warehouse', true, true
  FROM tenants t
 WHERE NOT EXISTS (SELECT 1 FROM warehouses w WHERE w.tenant_id = t.id AND w.is_default AND w.is_active);

INSERT INTO document_sequences (tenant_id, doc_type, scope, prefix)
SELECT t.id, 'stock_entry', '', 'SE-'
  FROM tenants t
 WHERE NOT EXISTS (SELECT 1 FROM document_sequences d WHERE d.tenant_id = t.id AND d.doc_type = 'stock_entry' AND d.scope = '');

UPDATE stock_movements m
   SET warehouse_id = w.id
  FROM warehouses w
 WHERE m.warehouse_id IS NULL
   AND w.tenant_id = m.tenant_id
   AND w.is_default
   AND w.is_active;

INSERT INTO stock_balances (tenant_id, item_id, warehouse_id, quantity_milli, avg_cost, value)
SELECT m.tenant_id,
       m.item_id,
       m.warehouse_id,
       SUM(m.quantity_milli),
       COALESCE(i.cost_price, 0),
       ROUND(COALESCE(i.cost_price, 0)::numeric * SUM(m.quantity_milli) / 1000)::bigint
  FROM stock_movements m
  JOIN items i ON i.id = m.item_id AND i.tenant_id = m.tenant_id
 WHERE m.warehouse_id IS NOT NULL
 GROUP BY m.tenant_id, m.item_id, m.warehouse_id, i.cost_price
ON CONFLICT (tenant_id, item_id, warehouse_id) DO NOTHING;
