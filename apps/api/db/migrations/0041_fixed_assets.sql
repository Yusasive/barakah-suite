-- Milestone 4 Slice 5 (M4-S5): Fixed Assets (PRD FA-001 .. FA-009).
-- Categories, asset register, idempotent monthly depreciation runs, disposals, transfers, and maintenance logs.

-- 1. Asset categories (FA-002) -----------------------------------------------
CREATE TABLE asset_categories (
  id                     UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code                   TEXT,
  name                   TEXT        NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  depreciation_method    TEXT        NOT NULL DEFAULT 'straight_line'
                         CHECK (depreciation_method IN ('straight_line', 'reducing_balance')),
  useful_life_months     INTEGER     NOT NULL CHECK (useful_life_months BETWEEN 1 AND 600),
  residual_value_bps     INTEGER     NOT NULL DEFAULT 0 CHECK (residual_value_bps BETWEEN 0 AND 9999),
  asset_account_id       UUID,
  accum_dep_account_id   UUID,
  dep_expense_account_id UUID,
  is_active              BOOLEAN     NOT NULL DEFAULT true,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, asset_account_id)       REFERENCES accounts(tenant_id, id),
  FOREIGN KEY (tenant_id, accum_dep_account_id)   REFERENCES accounts(tenant_id, id),
  FOREIGN KEY (tenant_id, dep_expense_account_id) REFERENCES accounts(tenant_id, id)
);
CREATE UNIQUE INDEX asset_categories_name_live
  ON asset_categories (tenant_id, lower(btrim(name))) WHERE is_active;

ALTER TABLE asset_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE asset_categories FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON asset_categories FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON asset_categories FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON asset_categories TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON asset_categories TO barakah_app;

-- 2. Fixed assets register (FA-001, FA-003, FA-005, FA-006) ------------------
CREATE TABLE fixed_assets (
  id                        UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                 UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code                      TEXT        NOT NULL CHECK (char_length(btrim(code)) BETWEEN 2 AND 60),
  name                      TEXT        NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 200),
  category_id               UUID        NOT NULL,
  purchase_date             DATE        NOT NULL,
  capitalisation_date       DATE        NOT NULL,
  purchase_cost             BIGINT      NOT NULL CHECK (purchase_cost > 0),
  residual_value            BIGINT      NOT NULL DEFAULT 0 CHECK (residual_value >= 0 AND residual_value <= purchase_cost),
  useful_life_months        INTEGER     NOT NULL CHECK (useful_life_months BETWEEN 1 AND 600),
  depreciation_method       TEXT        NOT NULL CHECK (depreciation_method IN ('straight_line', 'reducing_balance')),
  accumulated_depreciation  BIGINT      NOT NULL DEFAULT 0 CHECK (accumulated_depreciation >= 0),
  supplier_id               UUID,
  bill_id                   UUID,
  branch_id                 UUID,
  location                  TEXT,
  custodian_id              UUID,
  serial_number             TEXT,
  status                    TEXT        NOT NULL DEFAULT 'active'
                            CHECK (status IN ('active', 'under_maintenance', 'disposed', 'written_off')),
  capitalisation_journal_id UUID,
  disposal_date             DATE,
  disposal_proceeds         BIGINT      CHECK (disposal_proceeds IS NULL OR disposal_proceeds >= 0),
  disposal_gain_loss        BIGINT,
  disposal_reason           TEXT,
  disposal_journal_id       UUID,
  notes                     TEXT,
  created_by                UUID        REFERENCES users(id),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, category_id)               REFERENCES asset_categories(tenant_id, id),
  FOREIGN KEY (tenant_id, supplier_id)               REFERENCES contacts(tenant_id, id),
  FOREIGN KEY (tenant_id, bill_id)                   REFERENCES bills(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id)                 REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, custodian_id)              REFERENCES employees(tenant_id, id),
  FOREIGN KEY (tenant_id, capitalisation_journal_id) REFERENCES journal_entries(tenant_id, id),
  FOREIGN KEY (tenant_id, disposal_journal_id)       REFERENCES journal_entries(tenant_id, id)
);
CREATE UNIQUE INDEX fixed_assets_code_uniq ON fixed_assets (tenant_id, lower(btrim(code)));
CREATE INDEX fixed_assets_cat_idx ON fixed_assets (tenant_id, category_id, status);

ALTER TABLE fixed_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE fixed_assets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON fixed_assets FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON fixed_assets FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON fixed_assets TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON fixed_assets TO barakah_app;

-- 3. Monthly depreciation runs (FA-004, idempotent per period) ---------------
CREATE TABLE depreciation_runs (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period_year  INTEGER     NOT NULL CHECK (period_year BETWEEN 2000 AND 2100),
  period_month INTEGER     NOT NULL CHECK (period_month BETWEEN 1 AND 12),
  run_date     DATE        NOT NULL,
  asset_count  INTEGER     NOT NULL DEFAULT 0,
  total_amount BIGINT      NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  journal_id   UUID,
  created_by   UUID        REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, period_year, period_month),
  FOREIGN KEY (tenant_id, journal_id) REFERENCES journal_entries(tenant_id, id)
);

ALTER TABLE depreciation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE depreciation_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON depreciation_runs FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON depreciation_runs FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON depreciation_runs TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON depreciation_runs TO barakah_app;

-- 4. Depreciation lines (per-asset schedule entries) -------------------------
CREATE TABLE depreciation_lines (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_id               UUID        NOT NULL,
  asset_id             UUID        NOT NULL,
  amount               BIGINT      NOT NULL CHECK (amount > 0),
  accumulated_after    BIGINT      NOT NULL,
  net_book_value_after BIGINT      NOT NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, run_id, asset_id),
  FOREIGN KEY (tenant_id, run_id)   REFERENCES depreciation_runs(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, asset_id) REFERENCES fixed_assets(tenant_id, id)
);

ALTER TABLE depreciation_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE depreciation_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON depreciation_lines FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON depreciation_lines FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON depreciation_lines TO barakah_platform;
GRANT SELECT, INSERT ON depreciation_lines TO barakah_app;

-- 5. Asset transfers (FA-009) ------------------------------------------------
CREATE TABLE asset_transfers (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_id          UUID        NOT NULL,
  transfer_date     DATE        NOT NULL,
  from_branch_id    UUID,
  to_branch_id      UUID,
  from_custodian_id UUID,
  to_custodian_id   UUID,
  from_location     TEXT,
  to_location       TEXT,
  reason            TEXT,
  created_by        UUID        REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, asset_id)          REFERENCES fixed_assets(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, from_branch_id)    REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, to_branch_id)      REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, from_custodian_id) REFERENCES employees(tenant_id, id),
  FOREIGN KEY (tenant_id, to_custodian_id)   REFERENCES employees(tenant_id, id)
);

ALTER TABLE asset_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE asset_transfers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON asset_transfers FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON asset_transfers FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON asset_transfers TO barakah_platform;
GRANT SELECT, INSERT ON asset_transfers TO barakah_app;

-- 6. Maintenance logs (FA-007) -----------------------------------------------
CREATE TABLE asset_maintenance_logs (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_id         UUID        NOT NULL,
  maintenance_date DATE        NOT NULL,
  next_due_date    DATE,
  description      TEXT        NOT NULL CHECK (char_length(btrim(description)) BETWEEN 2 AND 400),
  cost             BIGINT      NOT NULL DEFAULT 0 CHECK (cost >= 0),
  capitalise       BOOLEAN     NOT NULL DEFAULT false,
  journal_id       UUID,
  created_by       UUID        REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, asset_id)   REFERENCES fixed_assets(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, journal_id) REFERENCES journal_entries(tenant_id, id)
);

ALTER TABLE asset_maintenance_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE asset_maintenance_logs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON asset_maintenance_logs FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON asset_maintenance_logs FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON asset_maintenance_logs TO barakah_platform;
GRANT SELECT, INSERT ON asset_maintenance_logs TO barakah_app;
