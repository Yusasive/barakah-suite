-- Stock on hand. A tracked item's quantity is the sum of its movements, so it can never drift from what happened:
-- purchases and sales returns put stock in, sales and purchase returns take it out, and an adjustment corrects a count.
-- Services and anything not counted stay untracked.
ALTER TABLE items ADD COLUMN track_stock BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE bill_lines ADD COLUMN item_id UUID;

CREATE TABLE stock_movements (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  item_id       UUID NOT NULL REFERENCES items(id),
  movement_date DATE NOT NULL,
  quantity_milli BIGINT NOT NULL CHECK (quantity_milli <> 0),      -- thousandths; positive in, negative out
  kind          TEXT NOT NULL CHECK (kind IN ('purchase','sale','sale_return','purchase_return','adjustment','cancellation')),
  source_type   TEXT,
  source_id     UUID,
  note          TEXT,
  created_by    UUID REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX stock_movements_item_idx ON stock_movements (tenant_id, item_id, movement_date DESC, created_at DESC);
CREATE INDEX stock_movements_source_idx ON stock_movements (tenant_id, source_type, source_id);

ALTER TABLE stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_movements FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON stock_movements FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON stock_movements TO barakah_platform;
-- append-only: a mistake is corrected by another movement, never by editing history
GRANT SELECT, INSERT ON stock_movements TO barakah_app;
