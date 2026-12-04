-- Ensure dynamic platform_roles seeded in 0063 include the funding approval
-- and plan management permissions introduced alongside 0067 and 0068.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'platform_roles'
  ) THEN
    UPDATE platform_roles
    SET permissions = array_append(permissions, 'funding:approve'),
        updated_at = now()
    WHERE key IN ('super_admin', 'finance')
      AND NOT ('funding:approve' = ANY(permissions));

    UPDATE platform_roles
    SET permissions = array_append(permissions, 'plans:manage'),
        updated_at = now()
    WHERE key = 'finance'
      AND NOT ('plans:manage' = ANY(permissions));

    UPDATE platform_roles
    SET permissions = array_append(permissions, 'funding:review'),
        updated_at = now()
    WHERE key = 'kyc_reviewer'
      AND NOT ('funding:review' = ANY(permissions));
  END IF;
END $$;
