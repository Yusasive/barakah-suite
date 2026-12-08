-- 0100_staff_performance_rls.sql
-- staff_sales_commissions and staff_implementations (0096) carry tenant_id, so like every such table they get
-- forced RLS with the tenant_isolation policy (same shape as agent_commissions in 0062). Only the platform role
-- uses them today; platform_all keeps its access.

ALTER TABLE staff_sales_commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_sales_commissions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON staff_sales_commissions;
CREATE POLICY tenant_isolation ON staff_sales_commissions FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS platform_all ON staff_sales_commissions;
CREATE POLICY platform_all ON staff_sales_commissions FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);

ALTER TABLE staff_implementations ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_implementations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON staff_implementations;
CREATE POLICY tenant_isolation ON staff_implementations FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS platform_all ON staff_implementations;
CREATE POLICY platform_all ON staff_implementations FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
