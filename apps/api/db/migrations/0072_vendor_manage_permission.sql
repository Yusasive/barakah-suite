-- Vendor governance (approve, suspend, feature, moderate reviews, ranking) gets its own permission instead of being
-- open to every staff member. Roles stored in the database get it where the built-in defaults have it.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'platform_roles'
  ) THEN
    UPDATE platform_roles
    SET permissions = array_append(permissions, 'vendors:manage'),
        updated_at = now()
    WHERE key IN ('super_admin', 'kyc_reviewer')
      AND NOT ('vendors:manage' = ANY(permissions));
  END IF;
END $$;
