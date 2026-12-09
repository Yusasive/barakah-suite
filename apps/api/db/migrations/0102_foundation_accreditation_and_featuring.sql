-- 0102_foundation_accreditation_and_featuring.sql
-- Zakah & Waqf organisations onboarded on Barakah can be listed among the accredited foundations businesses remit
-- Zakah to. The organisation applies (with the account remittances are paid into); the Admin Console approves,
-- which adds or refreshes its zakah_foundations entry. A listed foundation can ask to be featured; featured
-- foundations are shown first. The Admin Console can also feature or unfeature any foundation directly.

-- organisation_tenant_id, not tenant_id: the listing is the platform's record about an organisation, read by every
-- business, not a row the organisation owns (tenant_id would put it under tenant RLS).
ALTER TABLE zakah_foundations
  ADD COLUMN IF NOT EXISTS organisation_tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS focus       TEXT NOT NULL DEFAULT 'zakah'
    CHECK (focus IN ('zakah', 'waqf', 'zakah_waqf')),
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS location    TEXT,
  ADD COLUMN IF NOT EXISTS website     TEXT,
  ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS featured_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES platform_users(id);

-- one listing per organisation
CREATE UNIQUE INDEX IF NOT EXISTS zakah_foundations_organisation_uidx
  ON zakah_foundations (organisation_tenant_id) WHERE organisation_tenant_id IS NOT NULL;

-- What an organisation has asked for: to be accredited (listed), or to be featured. Owned by the organisation;
-- decided by the platform. The decision's effect lives in zakah_foundations, which only the platform writes, so a
-- request row can never list or feature anyone by itself.
CREATE TABLE IF NOT EXISTS foundation_listing_requests (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind           TEXT        NOT NULL CHECK (kind IN ('accreditation', 'feature')),
  status         TEXT        NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'approved', 'declined', 'withdrawn')),
  -- accreditation: name, registrationNo, email, phone, focus, description, location, website,
  --                bankName, bankAccountNo, bankAccountName
  details        JSONB       NOT NULL DEFAULT '{}'::jsonb,
  note           TEXT,
  decision_note  TEXT,
  reviewed_by    UUID        REFERENCES platform_users(id),
  reviewed_at    TIMESTAMPTZ,
  created_by     UUID        REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

-- at most one open request of each kind per organisation
CREATE UNIQUE INDEX IF NOT EXISTS foundation_listing_requests_open_uidx
  ON foundation_listing_requests (tenant_id, kind) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS foundation_listing_requests_status_idx
  ON foundation_listing_requests (status, created_at);

ALTER TABLE foundation_listing_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE foundation_listing_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON foundation_listing_requests;
-- an organisation only ever opens or withdraws its own requests; approving and declining is the platform's
CREATE POLICY tenant_isolation ON foundation_listing_requests FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND status IN ('pending', 'withdrawn')
    AND reviewed_by IS NULL
  );
DROP POLICY IF EXISTS platform_all ON foundation_listing_requests;
CREATE POLICY platform_all ON foundation_listing_requests FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON foundation_listing_requests TO barakah_app;
GRANT UPDATE (status, updated_at) ON foundation_listing_requests TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON foundation_listing_requests TO barakah_platform;
