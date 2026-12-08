-- How stock leaving is valued: weighted average (as before), first in first out, last in first out, or first to
-- expire first out. Every receipt is kept as a layer with its unit cost and expiry date, so any method can be used
-- and what is left of each batch is known.
ALTER TABLE tenant_settings
  ADD COLUMN IF NOT EXISTS costing_method TEXT NOT NULL DEFAULT 'weighted_average'
    CHECK (costing_method IN ('weighted_average', 'fifo', 'lifo', 'fefo'));

CREATE TABLE stock_layers (
  id                  UUID PRIMARY KEY,
  tenant_id           UUID NOT NULL REFERENCES tenants(id),
  item_id             UUID NOT NULL,
  warehouse_id        UUID NOT NULL,
  received_on         DATE NOT NULL,
  unit_cost           BIGINT NOT NULL CHECK (unit_cost >= 0),
  qty_in_milli        BIGINT NOT NULL CHECK (qty_in_milli > 0),
  qty_remaining_milli BIGINT NOT NULL CHECK (qty_remaining_milli >= 0 AND qty_remaining_milli <= qty_in_milli),
  expiry_date         DATE,
  source_type         TEXT,
  source_id           UUID,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, item_id)      REFERENCES items (tenant_id, id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id)
);
CREATE INDEX stock_layers_open_idx
  ON stock_layers (tenant_id, item_id, warehouse_id, received_on, created_at)
  WHERE qty_remaining_milli > 0;
CREATE INDEX stock_layers_source_idx ON stock_layers (tenant_id, source_type, source_id);

ALTER TABLE stock_layers ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_layers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_layers FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON stock_layers FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON stock_layers TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON stock_layers TO barakah_app;

-- What is on hand today becomes one opening layer per item and warehouse, at its average cost.
INSERT INTO stock_layers (id, tenant_id, item_id, warehouse_id, received_on, unit_cost, qty_in_milli,
                          qty_remaining_milli, source_type)
SELECT gen_random_uuid(), b.tenant_id, b.item_id, b.warehouse_id, current_date, b.avg_cost,
       b.quantity_milli, b.quantity_milli, 'opening_balance'
  FROM stock_balances b
 WHERE b.quantity_milli > 0;
