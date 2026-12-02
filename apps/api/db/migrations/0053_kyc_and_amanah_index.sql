-- Milestone 5 Slices 1 & 2 (M5-S1, M5-S2):
-- Shared KYC & Business Verification + Barakah Amanah Index (BAI) daily snapshots & inactive weeks.
-- Forced row-level security (ENABLE + FORCE) on all tenant tables, matching M4 conventions.

-- 1. Shared KYC & Business Verification (30 pts pillar for BAI + gate for Vendor Network) -----
CREATE TABLE kyc_verifications (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  criterion      TEXT        NOT NULL CHECK (criterion IN (
                   'business_profile',
                   'owner_nin',
                   'cac_registration',
                   'tax_id',
                   'business_address',
                   'bank_bvn'
                 )),
  status         TEXT        NOT NULL DEFAULT 'pending' CHECK (status IN (
                   'not_submitted',
                   'pending',
                   'approved',
                   'rejected',
                   'expired',
                   'revoked'
                 )),
  reference_no   TEXT,
  evidence_note  TEXT,
  attachment_id  UUID,
  submitted_by   UUID        REFERENCES users(id),
  submitted_at   TIMESTAMPTZ,
  reviewed_by    UUID,
  reviewed_at    TIMESTAMPTZ,
  review_reason  TEXT,
  expires_at     DATE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, criterion)
);
CREATE INDEX kyc_verifications_status_idx ON kyc_verifications (status, submitted_at);

ALTER TABLE kyc_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE kyc_verifications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON kyc_verifications FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON kyc_verifications FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON kyc_verifications TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON kyc_verifications TO barakah_platform;

-- 2. Documented legitimate inactive weeks (excluded from eligible_weeks denominator) ----------
CREATE TABLE amanah_inactive_weeks (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  week_start   DATE        NOT NULL,
  reason       TEXT        NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 4 AND 300),
  created_by   UUID        REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, week_start)
);

ALTER TABLE amanah_inactive_weeks ENABLE ROW LEVEL SECURITY;
ALTER TABLE amanah_inactive_weeks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON amanah_inactive_weeks FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON amanah_inactive_weeks FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, DELETE ON amanah_inactive_weeks TO barakah_app;
GRANT SELECT ON amanah_inactive_weeks TO barakah_platform;

-- 3. Daily Barakah Amanah Index (BAI) snapshots (rolling 90-day evaluation) -------------------
CREATE TABLE amanah_index_snapshots (
  id                        UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                 UUID          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  snapshot_date             DATE          NOT NULL,
  records_score             NUMERIC(6, 4) NOT NULL DEFAULT 0 CHECK (records_score >= 0 AND records_score <= 40),
  va_score                  NUMERIC(6, 4) NOT NULL DEFAULT 0 CHECK (va_score >= 0 AND va_score <= 30),
  kyc_score                 NUMERIC(6, 4) NOT NULL DEFAULT 0 CHECK (kyc_score >= 0 AND kyc_score <= 30),
  base_score                NUMERIC(7, 4) NOT NULL DEFAULT 0 CHECK (base_score >= 0 AND base_score <= 100),
  compliance_deduction      NUMERIC(6, 4) NOT NULL DEFAULT 0 CHECK (compliance_deduction >= 0 AND compliance_deduction <= 100),
  effective_score           NUMERIC(7, 4) NOT NULL DEFAULT 0 CHECK (effective_score >= 0 AND effective_score <= 100),
  readiness_band            TEXT          NOT NULL CHECK (readiness_band IN (
                              'foundation',
                              'developing',
                              'progressing',
                              'finance_ready',
                              'advanced'
                            )),
  compliance_classification TEXT          NOT NULL DEFAULT 'first_time_applicant' CHECK (compliance_classification IN (
                              'first_time_applicant',
                              'compliant',
                              'proven',
                              'distinguished',
                              'under_recovery',
                              'non_compliant',
                              'restricted'
                            )),
  qualifying_streak_days    INTEGER       NOT NULL DEFAULT 0 CHECK (qualifying_streak_days >= 0),
  active_history_days       INTEGER       NOT NULL DEFAULT 0 CHECK (active_history_days >= 0),
  mandatory_kyc_complete    BOOLEAN       NOT NULL DEFAULT false,
  eligible_to_apply         BOOLEAN       NOT NULL DEFAULT false,
  application_locked        BOOLEAN       NOT NULL DEFAULT true,
  lock_reasons              JSONB         NOT NULL DEFAULT '[]'::jsonb,
  breakdown                 JSONB         NOT NULL DEFAULT '{}'::jsonb,
  calculated_at             TIMESTAMPTZ   NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, snapshot_date)
);
CREATE INDEX amanah_snapshots_tenant_date_idx ON amanah_index_snapshots (tenant_id, snapshot_date DESC);

ALTER TABLE amanah_index_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE amanah_index_snapshots FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON amanah_index_snapshots FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON amanah_index_snapshots FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON amanah_index_snapshots TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON amanah_index_snapshots TO barakah_platform;
