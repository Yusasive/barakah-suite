-- 0085 created three partner tables that carry tenant_id without row-level security. Every table with tenant_id must
-- force RLS with the tenant_isolation policy, so the business app role can only ever see its own rows; staff keep
-- full access through the platform role, which is the only role the partner services use.
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['partner_commission_ledger', 'partner_prospects', 'partner_attribution_disputes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I FOR ALL TO barakah_app '
      'USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) '
      'WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)',
      tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS platform_all ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY platform_all ON %I FOR ALL TO barakah_platform USING (true) WITH CHECK (true)',
      tbl
    );
  END LOOP;
END $$;

-- 0085 also let Support and KYC reviewer staff read partners. Partner data includes what referred businesses paid,
-- which stays with Super admin and Finance; neither role had partners:read before 0085.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'platform_roles'
  ) THEN
    UPDATE platform_roles
       SET permissions = array_remove(permissions, 'partners:read'),
           updated_at = now()
     WHERE key IN ('support', 'kyc_reviewer')
       AND 'partners:read' = ANY(permissions);
  END IF;
END $$;
