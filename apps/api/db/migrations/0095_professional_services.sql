-- 0095_professional_services.sql
-- Professional Services Request (Accountants & Lawyers)
-- Phase 1: Super Admin maintains directory and assigns professionals;
-- Phase 2-ready: preferred_professional_id + verified directory fields allow direct user selection without redesign.

CREATE TABLE IF NOT EXISTS professionals (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  role_type       TEXT        NOT NULL CHECK (role_type IN ('accountant', 'lawyer')),
  full_name       TEXT        NOT NULL,
  firm_name       TEXT,
  email           TEXT        NOT NULL UNIQUE,
  phone           TEXT,
  location        TEXT,
  qualifications  TEXT,
  specialisations TEXT[]      NOT NULL DEFAULT '{}',
  bio             TEXT,
  is_verified     BOOLEAN     NOT NULL DEFAULT true,
  is_active       BOOLEAN     NOT NULL DEFAULT true,
  created_by      UUID        REFERENCES platform_users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS professionals_role_active_idx
  ON professionals (role_type, is_active, is_verified);

GRANT SELECT, INSERT, UPDATE, DELETE ON professionals TO barakah_platform;
GRANT SELECT ON professionals TO barakah_app;

CREATE TABLE IF NOT EXISTS professional_service_requests (
  id                        UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                 UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  reference                 TEXT        NOT NULL UNIQUE,
  professional_type         TEXT        NOT NULL CHECK (professional_type IN ('accountant', 'lawyer')),
  business_name             TEXT        NOT NULL,
  contact_name              TEXT        NOT NULL,
  contact_email             TEXT        NOT NULL,
  contact_phone             TEXT        NOT NULL,
  location                  TEXT        NOT NULL,
  service_type              TEXT        NOT NULL,
  description               TEXT        NOT NULL,
  status                    TEXT        NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'assigned', 'in_progress', 'completed', 'cancelled')),
  preferred_professional_id UUID        REFERENCES professionals(id) ON DELETE SET NULL,
  assigned_professional_id  UUID        REFERENCES professionals(id) ON DELETE SET NULL,
  assigned_by               UUID        REFERENCES platform_users(id),
  assigned_at               TIMESTAMPTZ,
  admin_notes               TEXT,
  requested_by              UUID        REFERENCES users(id),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS psr_tenant_created_idx
  ON professional_service_requests (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS psr_admin_filter_idx
  ON professional_service_requests (professional_type, status, created_at DESC);

ALTER TABLE professional_service_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE professional_service_requests FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON professional_service_requests;
CREATE POLICY tenant_isolation ON professional_service_requests FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS platform_all ON professional_service_requests;
CREATE POLICY platform_all ON professional_service_requests FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE ON professional_service_requests TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON professional_service_requests TO barakah_platform;
