-- Barakah Suite Funding Application Flow (Sections 1-5)
-- Supports 8 Shari'ah financing products across 3 categories, configurable product/review settings,
-- verified vendor procurement checks, application tracking, review workflow, and supplier onboarding requests.

INSERT INTO platform_counters (name) VALUES ('funding_application') ON CONFLICT (name) DO NOTHING;

-- 1. Platform-wide configurable funding settings (readable by tenants & staff, editable by authorised staff)
CREATE TABLE funding_config (
  key                        TEXT PRIMARY KEY,
  micro_murabaha_max_kobo    BIGINT NOT NULL DEFAULT 500000000 CHECK (micro_murabaha_max_kobo > 0),
  micro_murabaha_simplified  BOOLEAN NOT NULL DEFAULT true,
  ijarah_lease_durations     INTEGER[] NOT NULL DEFAULT ARRAY[6,12,18,24,36,48,60],
  allow_withdrawal_statuses  TEXT[] NOT NULL DEFAULT ARRAY['draft','submitted','additional_info_required'],
  review_stages              JSONB NOT NULL DEFAULT '["submitted","under_review","additional_info_required","approved","declined"]'::jsonb,
  approval_roles             TEXT[] NOT NULL DEFAULT ARRAY['super_admin','finance'],
  updated_by                 UUID,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO funding_config (key) VALUES ('default') ON CONFLICT (key) DO NOTHING;
GRANT SELECT ON funding_config TO barakah_app, barakah_platform;
GRANT INSERT, UPDATE ON funding_config TO barakah_platform;

-- 2. Funding Applications (tenant-scoped with mandatory FORCE RLS + cross-tenant platform access)
CREATE TABLE funding_applications (
  id                              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  reference                       TEXT UNIQUE,
  product_key                     TEXT NOT NULL CHECK (product_key IN (
                                    'murabaha', 'micro_murabaha', 'ijarah', 'istisna',
                                    'qard_hasan', 'salam', 'musharakah', 'mudarabah'
                                  )),
  category_key                    TEXT NOT NULL CHECK (category_key IN (
                                    'asset_trade', 'working_capital', 'partnership_investment'
                                  )),
  status                          TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
                                    'draft', 'submitted', 'under_review',
                                    'additional_info_required', 'approved', 'declined', 'withdrawn'
                                  )),
  applicant_profile               JSONB NOT NULL DEFAULT '{}'::jsonb,
  answers                         JSONB NOT NULL DEFAULT '{}'::jsonb,
  requested_amount_kobo           BIGINT NOT NULL DEFAULT 0 CHECK (requested_amount_kobo >= 0),
  vendor_id                       UUID REFERENCES vendor_profiles(id),
  vendor_product_id               UUID,
  goods_summary                   TEXT,
  quantity                        NUMERIC(14, 3),
  unit_price_kobo                 BIGINT CHECK (unit_price_kobo IS NULL OR unit_price_kobo >= 0),
  estimated_cost_kobo             BIGINT CHECK (estimated_cost_kobo IS NULL OR estimated_cost_kobo >= 0),
  price_source                    TEXT CHECK (price_source IS NULL OR price_source IN ('vendor_catalogue', 'supplier_quotation')),
  quotation_reference             TEXT,
  supplier_verification           JSONB NOT NULL DEFAULT '{}'::jsonb,
  eligibility_snapshot_id         UUID,
  eligibility_score               NUMERIC(7, 4),
  eligibility_band                TEXT,
  eligibility_checked_at          TIMESTAMPTZ,
  eligibility_result              JSONB NOT NULL DEFAULT '{}'::jsonb,
  info_request_message            TEXT,
  applicant_response              TEXT,
  applicant_responded_at          TIMESTAMPTZ,
  material_correction_pending     BOOLEAN NOT NULL DEFAULT false,
  material_correction_summary     TEXT,
  material_correction_confirmed_at TIMESTAMPTZ,
  material_correction_confirmed_by UUID REFERENCES users(id),
  decision_reason                 TEXT,
  reviewed_by                     UUID,
  reviewed_by_name                TEXT,
  decided_at                      TIMESTAMPTZ,
  created_by                      UUID REFERENCES users(id),
  submitted_by                    UUID REFERENCES users(id),
  submitted_at                    TIMESTAMPTZ,
  withdrawn_at                    TIMESTAMPTZ,
  created_at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX funding_applications_tenant_idx ON funding_applications (tenant_id, created_at DESC);
CREATE INDEX funding_applications_queue_idx ON funding_applications (status, product_key, submitted_at DESC);

ALTER TABLE funding_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE funding_applications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON funding_applications FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON funding_applications FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON funding_applications TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON funding_applications TO barakah_platform;

-- 3. Activity History & Internal Reviewer Notes / Material Correction Log
CREATE TABLE funding_application_events (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  application_id     UUID NOT NULL,
  event_type         TEXT NOT NULL,
  actor_kind         TEXT NOT NULL CHECK (actor_kind IN ('tenant', 'staff', 'system')),
  actor_id           UUID,
  actor_name         TEXT NOT NULL,
  is_internal        BOOLEAN NOT NULL DEFAULT false,
  is_material_change BOOLEAN NOT NULL DEFAULT false,
  message            TEXT,
  payload            JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, application_id) REFERENCES funding_applications(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX funding_app_events_idx ON funding_application_events (tenant_id, application_id, created_at ASC);

ALTER TABLE funding_application_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE funding_application_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON funding_application_events FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON funding_application_events FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON funding_application_events TO barakah_app;
GRANT SELECT, INSERT ON funding_application_events TO barakah_platform;

-- 4. Supplier Registration Requests routed through vendor onboarding & verification
CREATE TABLE supplier_registration_requests (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  application_id UUID,
  supplier_name  TEXT NOT NULL CHECK (char_length(btrim(supplier_name)) BETWEEN 2 AND 200),
  contact_person TEXT,
  phone          TEXT,
  email          TEXT,
  category       TEXT NOT NULL CHECK (char_length(btrim(category)) BETWEEN 2 AND 100),
  location       TEXT,
  notes          TEXT,
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'invited', 'verified', 'rejected')),
  requested_by   UUID REFERENCES users(id),
  reviewed_by    UUID,
  review_notes   TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX supplier_reg_req_status_idx ON supplier_registration_requests (status, created_at DESC);

ALTER TABLE supplier_registration_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE supplier_registration_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON supplier_registration_requests FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON supplier_registration_requests FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON supplier_registration_requests TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON supplier_registration_requests TO barakah_platform;

-- 5. Allow Admin reviewers to inspect attachments attached to funding applications
CREATE POLICY platform_read_funding ON attachments FOR SELECT TO barakah_platform
  USING (entity_type = 'funding_application');
GRANT SELECT ON attachments TO barakah_platform;
