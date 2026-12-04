-- Milestone 5 Slice 3 (M5-S3):
-- Amanah Financing Compliance Record (AFCR), Partner Institutions, Financing Applications,
-- Disbursed Facilities, Repayment Schedules, Verified Instalments, Disputes & Manual Overrides.
-- Forced row-level security (ENABLE + FORCE) on every table with tenant_id.

-- 1. Participating Financial Institutions (platform-wide directory) ------------------------------
CREATE TABLE financing_partners (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name                 TEXT        NOT NULL UNIQUE,
  code                 TEXT        NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_-]{2,24}$'),
  institution_type     TEXT        NOT NULL CHECK (institution_type IN (
                         'non_interest_bank',
                         'microfinance',
                         'dfi',
                         'cooperative',
                         'fintech'
                       )),
  supported_structures TEXT[]      NOT NULL CHECK (cardinality(supported_structures) >= 1),
  min_amount_kobo      BIGINT      NOT NULL DEFAULT 10000000 CHECK (min_amount_kobo >= 0),
  max_amount_kobo      BIGINT      NOT NULL DEFAULT 10000000000 CHECK (max_amount_kobo >= min_amount_kobo),
  contact_email        TEXT,
  status               TEXT        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT ON financing_partners TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON financing_partners TO barakah_platform;

INSERT INTO financing_partners (name, code, institution_type, supported_structures, min_amount_kobo, max_amount_kobo, contact_email, status)
VALUES
  (
    'Jaiz Bank Plc',
    'JAIZ',
    'non_interest_bank',
    ARRAY['murabahah', 'ijarah', 'istisna', 'salam', 'musharakah', 'mudarabah'],
    50000000,
    50000000000,
    'sme.desk@jaizbank.example.ng',
    'active'
  ),
  (
    'TAJBank Limited',
    'TAJ',
    'non_interest_bank',
    ARRAY['murabahah', 'micro_murabahah', 'ijarah', 'istisna', 'musharakah'],
    25000000,
    25000000000,
    'commercial@tajbank.example.ng',
    'active'
  ),
  (
    'Lotus Bank Limited',
    'LOTUS',
    'non_interest_bank',
    ARRAY['murabahah', 'micro_murabahah', 'ijarah', 'qard_hasan', 'salam'],
    10000000,
    15000000000,
    'ethical.finance@lotusbank.example.ng',
    'active'
  )
ON CONFLICT (code) DO NOTHING;

-- 2. Financing Applications (tenant-owned, non-punitive rejection outcomes) -------------------
CREATE TABLE financing_applications (
  id                                UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                         UUID          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  application_no                    TEXT          NOT NULL,
  partner_id                        UUID          REFERENCES financing_partners(id),
  funding_need                      TEXT          NOT NULL CHECK (funding_need IN (
                                      'working_capital',
                                      'inventory_stock',
                                      'equipment_assets',
                                      'purchase_order',
                                      'contract_execution',
                                      'receivables',
                                      'local_trade',
                                      'import_export',
                                      'agriculture',
                                      'expansion',
                                      'projects',
                                      'growth_capital',
                                      'social_concessionary'
                                    )),
  facility_structure                TEXT          NOT NULL CHECK (facility_structure IN (
                                      'murabahah',
                                      'micro_murabahah',
                                      'ijarah',
                                      'istisna',
                                      'qard_hasan',
                                      'salam',
                                      'musharakah',
                                      'mudarabah'
                                    )),
  title                             TEXT          NOT NULL,
  purpose                           TEXT          NOT NULL,
  requested_amount_kobo             BIGINT        NOT NULL CHECK (requested_amount_kobo > 0),
  preferred_tenure_months           INTEGER       NOT NULL CHECK (preferred_tenure_months BETWEEN 1 AND 120),
  status                            TEXT          NOT NULL DEFAULT 'draft' CHECK (status IN (
                                      'draft',
                                      'submitted',
                                      'under_review',
                                      'more_info_needed',
                                      'approved',
                                      'rejected',
                                      'withdrawn',
                                      'disbursed'
                                    )),
  rejection_category                TEXT          CHECK (rejection_category IS NULL OR rejection_category IN (
                                      'partner_policy',
                                      'sector_exposure',
                                      'documentation_gap',
                                      'affordability',
                                      'collateral_or_guarantee',
                                      'other'
                                    )),
  decision_note                     TEXT,
  snapshot_effective_score          NUMERIC(7, 4),
  snapshot_compliance_classification TEXT,
  notice_acknowledged_at            TIMESTAMPTZ,
  consent_granted_at                TIMESTAMPTZ,
  submitted_by                      UUID          REFERENCES users(id),
  submitted_at                      TIMESTAMPTZ,
  reviewed_by                       UUID,
  reviewed_at                       TIMESTAMPTZ,
  created_by                        UUID          REFERENCES users(id),
  created_at                        TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at                        TIMESTAMPTZ   NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, application_no)
);
CREATE INDEX financing_applications_status_idx ON financing_applications (status, submitted_at);
CREATE INDEX financing_applications_tenant_idx ON financing_applications (tenant_id, created_at DESC);

ALTER TABLE financing_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE financing_applications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON financing_applications FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON financing_applications FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON financing_applications TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON financing_applications TO barakah_platform;

-- 3. Disbursed Financing Facilities (platform/partner-verified; read-only to tenant) ---------
CREATE TABLE financing_facilities (
  id                    UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  application_id        UUID,
  partner_id            UUID        NOT NULL REFERENCES financing_partners(id),
  facility_ref          TEXT        NOT NULL,
  facility_structure    TEXT        NOT NULL CHECK (facility_structure IN (
                          'murabahah',
                          'micro_murabahah',
                          'ijarah',
                          'istisna',
                          'qard_hasan',
                          'salam',
                          'musharakah',
                          'mudarabah'
                        )),
  principal_amount_kobo BIGINT      NOT NULL CHECK (principal_amount_kobo > 0),
  markup_amount_kobo    BIGINT      NOT NULL DEFAULT 0 CHECK (markup_amount_kobo >= 0),
  total_repayable_kobo  BIGINT      NOT NULL CHECK (total_repayable_kobo >= principal_amount_kobo),
  tenure_months         INTEGER     NOT NULL CHECK (tenure_months BETWEEN 1 AND 120),
  disbursed_at          DATE        NOT NULL,
  maturity_date         DATE        NOT NULL,
  status                TEXT        NOT NULL DEFAULT 'active' CHECK (status IN (
                          'active',
                          'repaid',
                          'defaulted',
                          'written_off',
                          'restructured'
                        )),
  completed_on_time     BOOLEAN     NOT NULL DEFAULT false,
  had_arrears           BOOLEAN     NOT NULL DEFAULT false,
  default_confirmed_at  TIMESTAMPTZ,
  default_confirmed_by  UUID        REFERENCES platform_users(id),
  default_reason        TEXT,
  repaid_at             DATE,
  created_by            UUID        REFERENCES platform_users(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (facility_structure <> 'qard_hasan' OR markup_amount_kobo = 0),
  FOREIGN KEY (tenant_id, application_id) REFERENCES financing_applications(tenant_id, id),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, facility_ref)
);
CREATE INDEX financing_facilities_tenant_status_idx ON financing_facilities (tenant_id, status);

ALTER TABLE financing_facilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE financing_facilities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON financing_facilities FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON financing_facilities FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT ON financing_facilities TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON financing_facilities TO barakah_platform;

-- 4. Repayment Schedule & Partner-Verified Instalments ---------------------------------------
CREATE TABLE financing_repayments (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  facility_id       UUID        NOT NULL,
  instalment_no     INTEGER     NOT NULL CHECK (instalment_no >= 1),
  due_date          DATE        NOT NULL,
  amount_due_kobo   BIGINT      NOT NULL CHECK (amount_due_kobo > 0),
  amount_paid_kobo  BIGINT      NOT NULL DEFAULT 0 CHECK (amount_paid_kobo >= 0),
  status            TEXT        NOT NULL DEFAULT 'scheduled' CHECK (status IN (
                      'scheduled',
                      'partial',
                      'paid',
                      'overdue',
                      'waived'
                    )),
  paid_at           DATE,
  verified_at       TIMESTAMPTZ,
  verified_by       UUID        REFERENCES platform_users(id),
  payment_reference TEXT,
  max_days_overdue  INTEGER     NOT NULL DEFAULT 0 CHECK (max_days_overdue >= 0),
  resolved_at       DATE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, facility_id) REFERENCES financing_facilities(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, facility_id, instalment_no)
);
CREATE INDEX financing_repayments_facility_idx ON financing_repayments (tenant_id, facility_id, due_date);

ALTER TABLE financing_repayments ENABLE ROW LEVEL SECURITY;
ALTER TABLE financing_repayments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON financing_repayments FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON financing_repayments FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT ON financing_repayments TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON financing_repayments TO barakah_platform;

-- 5. Per-Tenant AFCR Compliance State (recovery countdowns, flags, approved overrides) --------
CREATE TABLE afcr_compliance_state (
  tenant_id                   UUID          PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  recovery_ends_at            DATE,
  recovery_reason             TEXT,
  has_fraud_or_compliance_flag BOOLEAN      NOT NULL DEFAULT false,
  compliance_flag_reason      TEXT,
  compliance_flag_set_at      TIMESTAMPTZ,
  compliance_flag_set_by      UUID          REFERENCES platform_users(id),
  manual_deduction_override   NUMERIC(6, 4) CHECK (manual_deduction_override IS NULL OR (manual_deduction_override >= 0 AND manual_deduction_override <= 100)),
  manual_override_expires_at  DATE,
  manual_override_reason      TEXT,
  manual_override_approved_by UUID          REFERENCES platform_users(id),
  updated_at                  TIMESTAMPTZ   NOT NULL DEFAULT now()
);

ALTER TABLE afcr_compliance_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE afcr_compliance_state FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON afcr_compliance_state FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON afcr_compliance_state FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT ON afcr_compliance_state TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON afcr_compliance_state TO barakah_platform;

-- 6. Customer Financing Disputes (tenants raise; platform staff investigate & resolve) -------
CREATE TABLE financing_disputes (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  facility_id        UUID,
  repayment_id       UUID,
  category           TEXT        NOT NULL CHECK (category IN (
                       'payment_not_reflected',
                       'incorrect_overdue_days',
                       'wrong_amount',
                       'default_dispute',
                       'recovery_period',
                       'other'
                     )),
  description        TEXT        NOT NULL,
  evidence_reference TEXT,
  status             TEXT        NOT NULL DEFAULT 'open' CHECK (status IN (
                       'open',
                       'under_review',
                       'upheld',
                       'rejected'
                     )),
  resolution_note    TEXT,
  raised_by          UUID        REFERENCES users(id),
  reviewed_by        UUID,
  reviewed_at        TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, facility_id) REFERENCES financing_facilities(tenant_id, id),
  FOREIGN KEY (tenant_id, repayment_id) REFERENCES financing_repayments(tenant_id, id),
  UNIQUE (tenant_id, id)
);
CREATE INDEX financing_disputes_status_idx ON financing_disputes (status, created_at);

ALTER TABLE financing_disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE financing_disputes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON financing_disputes FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON financing_disputes FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON financing_disputes TO barakah_app;
GRANT SELECT, UPDATE ON financing_disputes TO barakah_platform;

-- 7. AFCR Manual Adjustments (mandatory four-eyes secondary approval & evidence trail) -------
CREATE TABLE afcr_manual_adjustments (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  adjustment_type    TEXT        NOT NULL CHECK (adjustment_type IN (
                       'waive_recovery',
                       'set_compliance_flag',
                       'clear_compliance_flag',
                       'override_deduction',
                       'clear_default'
                     )),
  payload            JSONB       NOT NULL DEFAULT '{}'::jsonb,
  reason             TEXT        NOT NULL,
  evidence_reference TEXT        NOT NULL,
  requested_by       UUID        NOT NULL REFERENCES platform_users(id),
  requested_by_name  TEXT        NOT NULL,
  requested_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  status             TEXT        NOT NULL DEFAULT 'pending' CHECK (status IN (
                       'pending',
                       'approved',
                       'rejected',
                       'cancelled'
                     )),
  decided_by         UUID        REFERENCES platform_users(id),
  decided_by_name    TEXT,
  decided_at         TIMESTAMPTZ,
  decision_note      TEXT,
  CHECK (status <> 'approved' OR (decided_by IS NOT NULL AND decided_by <> requested_by)),
  UNIQUE (tenant_id, id)
);
CREATE INDEX afcr_manual_adjustments_status_idx ON afcr_manual_adjustments (status, requested_at DESC);

ALTER TABLE afcr_manual_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE afcr_manual_adjustments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON afcr_manual_adjustments FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON afcr_manual_adjustments FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT ON afcr_manual_adjustments TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON afcr_manual_adjustments TO barakah_platform;
