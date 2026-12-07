-- The Zakah & Waqf plan is for NGOs, foundations and Islamic charities. Until now it carried the same modules as
-- Growth Standard, so these organisations saw a trading business's screens. It now has its own tier and module set:
-- 'foundation' switches the web app to the charity workspace, accounting keeps the books behind it, and projects are
-- shown as programmes. Inventory, CRM, HR, payroll, fixed assets and documents are left out.
UPDATE plans
   SET tier = 'foundation',
       modules = ARRAY['dashboard','reports','org','billing','accounting','islamic','projects','funding','foundation'],
       description = 'For NGOs, foundations and Islamic charities: donors, donations, beneficiaries, Zakah and Waqf funds, programmes and reports. Custom organisation pricing available.',
       sort_order = 11
 WHERE key = 'zakah-waqf-foundation';

-- A disbursement can say which programme it serves, so programme spending and fund allocations can be followed.
ALTER TABLE islamic_disbursements ADD COLUMN IF NOT EXISTS project_id UUID;
ALTER TABLE islamic_disbursements DROP CONSTRAINT IF EXISTS islamic_disbursements_project_fk;
ALTER TABLE islamic_disbursements
  ADD CONSTRAINT islamic_disbursements_project_fk
  FOREIGN KEY (tenant_id, project_id) REFERENCES projects(tenant_id, id);
CREATE INDEX IF NOT EXISTS islamic_disbursements_project_idx
  ON islamic_disbursements (tenant_id, project_id) WHERE project_id IS NOT NULL;

-- Fund allocation: part of a fund's balance earmarked for a programme. It moves no money and posts nothing to the
-- ledger; it reserves the amount so it is not allocated twice. Paid disbursements from the same fund for the same
-- programme count against it.
CREATE TABLE IF NOT EXISTS islamic_fund_allocations (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  fund_id         UUID        NOT NULL,
  project_id      UUID        NOT NULL,
  amount_kobo     BIGINT      NOT NULL CHECK (amount_kobo > 0),
  allocation_date DATE        NOT NULL,
  note            TEXT,
  created_by      UUID        REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, fund_id) REFERENCES islamic_funds(tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES projects(tenant_id, id),
  UNIQUE (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS islamic_fund_allocations_fund_idx ON islamic_fund_allocations (tenant_id, fund_id);

ALTER TABLE islamic_fund_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE islamic_fund_allocations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON islamic_fund_allocations;
CREATE POLICY tenant_isolation ON islamic_fund_allocations FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS platform_all ON islamic_fund_allocations;
CREATE POLICY platform_all ON islamic_fund_allocations FOR ALL TO barakah_platform USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON islamic_fund_allocations TO barakah_app;
GRANT SELECT ON islamic_fund_allocations TO barakah_platform;
