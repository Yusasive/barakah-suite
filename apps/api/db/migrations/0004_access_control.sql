-- Permissions, role grants, branches and invitations (PRD RBAC-001 to RBAC-006, AUTH-011, AUTH-014).

-- The catalogue of permissions that exist. Global reference data, synchronised from code at start-up.
CREATE TABLE permissions (
  key         TEXT PRIMARY KEY,
  module      TEXT NOT NULL,
  resource    TEXT NOT NULL,
  action      TEXT NOT NULL CHECK (action IN ('read','create','edit','delete','approve','export')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON permissions TO barakah_app;
GRANT SELECT ON permissions TO barakah_platform;

ALTER TABLE roles
  ADD COLUMN description TEXT,
  ADD COLUMN updated_at  TIMESTAMPTZ NOT NULL DEFAULT now();

-- What each role may do. A grant is a permission or a wildcard such as accounting:*:read.
CREATE TABLE role_permissions (
  tenant_id   UUID NOT NULL,
  role_id     UUID NOT NULL,
  permission  TEXT NOT NULL CHECK (permission ~ '^[a-z_*]+:[a-z_*]+:[a-z*]+$'),
  PRIMARY KEY (tenant_id, role_id, permission),
  FOREIGN KEY (tenant_id, role_id) REFERENCES roles (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE branches (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  code        TEXT NOT NULL,
  name        TEXT NOT NULL,
  is_default  BOOLEAN NOT NULL DEFAULT false,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX branches_one_default_idx ON branches (tenant_id) WHERE is_default;

-- The invitation token is "<tenant id>.<random>". The tenant id is not secret; it lets the public accept
-- endpoint set the tenant context so row-level security still applies. Only the hash of the whole token is stored.
CREATE TABLE invitations (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  email       TEXT NOT NULL,
  role_id     UUID NOT NULL,
  branch_ids  UUID[],
  token_hash  TEXT NOT NULL UNIQUE,
  invited_by  UUID NOT NULL REFERENCES users(id),
  expires_at  TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, role_id) REFERENCES roles (tenant_id, id)
);
CREATE INDEX invitations_tenant_email_idx ON invitations (tenant_id, lower(email));

ALTER TABLE tenant_users ADD COLUMN deactivated_at TIMESTAMPTZ;

-- Standard tenant isolation for the new tables.
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['role_permissions','branches','invitations']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I FOR ALL TO barakah_app
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    EXECUTE format('CREATE POLICY platform_read ON %I FOR SELECT TO barakah_platform USING (true)', t);
    EXECUTE format('GRANT SELECT ON %I TO barakah_platform', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON role_permissions TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON branches, invitations TO barakah_app;
GRANT DELETE ON roles TO barakah_app;
