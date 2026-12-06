-- Reading the staff audit trail becomes a permission (audit:read) instead of a check on the super_admin role name,
-- so it can be given to a custom role such as a compliance auditor. Only super admins hold it by default.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'platform_roles'
  ) THEN
    UPDATE platform_roles
    SET permissions = array_append(permissions, 'audit:read'),
        updated_at = now()
    WHERE key = 'super_admin'
      AND NOT ('audit:read' = ANY(permissions));
  END IF;
END $$;
