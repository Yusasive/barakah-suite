-- Align Vendor Network RLS policy names to `tenant_isolation` so apps/api/test/rls.test.ts
-- structural assertions pass cleanly on all tenant-owned tables (idempotent for fresh and existing DBs).

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'vendor_profiles' AND policyname = 'tenant_own_vendor') THEN
    ALTER POLICY tenant_own_vendor ON vendor_profiles RENAME TO tenant_isolation;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'vendor_products' AND policyname = 'tenant_own_products') THEN
    ALTER POLICY tenant_own_products ON vendor_products RENAME TO tenant_isolation;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'vendor_supplier_links' AND policyname = 'tenant_own_links') THEN
    ALTER POLICY tenant_own_links ON vendor_supplier_links RENAME TO tenant_isolation;
  END IF;
END $$;
