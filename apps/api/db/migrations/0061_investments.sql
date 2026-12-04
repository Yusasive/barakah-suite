-- Milestone 5 PRD Module 14: Shari'ah-Compliant Investments (INVST-001..007)
-- Platform-managed listings with mandatory regulatory compliance sign-off before opening,
-- eligibility gates (minimum BAI score, KYC verification), risk disclosures, and tenant applications.

CREATE TABLE investment_listings (
  id                       UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  title                    TEXT          NOT NULL,
  description              TEXT          NOT NULL,
  listing_type             TEXT          NOT NULL CHECK (listing_type IN ('equity', 'sukuk', 'fund', 'partnership', 'murabahah_pool')),
  issuer                   TEXT          NOT NULL,
  sector                   TEXT          NOT NULL,
  geography                TEXT          NOT NULL DEFAULT 'Nigeria',
  minimum_amount_kobo      BIGINT        NOT NULL CHECK (minimum_amount_kobo > 0),
  target_amount_kobo       BIGINT        NOT NULL CHECK (target_amount_kobo >= minimum_amount_kobo),
  subscribed_amount_kobo   BIGINT        NOT NULL DEFAULT 0 CHECK (subscribed_amount_kobo >= 0),
  allow_oversubscription   BOOLEAN       NOT NULL DEFAULT false,
  expected_return_bps      INTEGER       NOT NULL CHECK (expected_return_bps >= 0),
  risk_level               TEXT          NOT NULL CHECK (risk_level IN ('low', 'moderate', 'high')),
  risk_disclosure          TEXT          NOT NULL,
  currency                 CHAR(3)       NOT NULL DEFAULT 'NGN',
  start_date               DATE          NOT NULL,
  end_date                 DATE          NOT NULL,
  min_amanah_score         INTEGER       NOT NULL DEFAULT 0 CHECK (min_amanah_score BETWEEN 0 AND 100),
  require_kyc              BOOLEAN       NOT NULL DEFAULT true,
  prospectus_url           TEXT,
  term_sheet_url           TEXT,
  regulatory_signed_off    BOOLEAN       NOT NULL DEFAULT false,
  regulatory_signoff_ref   TEXT,
  regulatory_signed_off_by UUID          REFERENCES platform_users(id),
  regulatory_signed_off_at TIMESTAMPTZ,
  status                   TEXT          NOT NULL DEFAULT 'draft' CHECK (status IN (
                             'draft', 'open', 'closed', 'fully_subscribed', 'cancelled'
                           )),
  created_by               UUID          REFERENCES platform_users(id),
  created_at               TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CHECK (status <> 'open' OR regulatory_signed_off = true),
  CHECK (allow_oversubscription OR subscribed_amount_kobo <= target_amount_kobo)
);

GRANT SELECT ON investment_listings TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON investment_listings TO barakah_platform;

CREATE TABLE investment_applications (
  id                              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                       UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  listing_id                      UUID        NOT NULL REFERENCES investment_listings(id),
  amount_kobo                     BIGINT      NOT NULL CHECK (amount_kobo > 0),
  status                          TEXT        NOT NULL DEFAULT 'submitted' CHECK (status IN (
                                    'submitted', 'under_review', 'more_info_needed', 'approved', 'rejected', 'withdrawn'
                                  )),
  risk_disclosure_acknowledged_at TIMESTAMPTZ NOT NULL,
  reviewer_note                   TEXT,
  submitted_by                    UUID        REFERENCES users(id),
  reviewed_by                     UUID        REFERENCES platform_users(id),
  reviewed_at                     TIMESTAMPTZ,
  created_at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX investment_applications_listing_idx ON investment_applications (listing_id, status);

ALTER TABLE investment_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE investment_applications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON investment_applications FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON investment_applications FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON investment_applications TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON investment_applications TO barakah_platform;
