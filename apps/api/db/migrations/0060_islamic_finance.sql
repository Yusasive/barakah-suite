-- Milestone 5 PRD Module 13: Halal / Islamic Finance Layer
-- Zakah (Nisab, Settings, Assessments, Payments), Funds/Donors/Campaigns/Donations,
-- Beneficiaries & Disbursements, Waqf Assets, Qard Hasan (zero profit), and Purification.

-- 1. Platform Nisab Rates (Gold 85g / Silver 595g) --------------------------------------------
CREATE TABLE zakah_nisab_rates (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  standard        TEXT        NOT NULL CHECK (standard IN ('gold', 'silver')),
  weight_grams    NUMERIC(8, 2) NOT NULL,
  price_per_gram_kobo BIGINT  NOT NULL CHECK (price_per_gram_kobo > 0),
  nisab_kobo      BIGINT      NOT NULL CHECK (nisab_kobo > 0),
  currency        CHAR(3)     NOT NULL DEFAULT 'NGN',
  effective_date  DATE        NOT NULL,
  source_note     TEXT        NOT NULL,
  created_by      UUID        REFERENCES platform_users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX zakah_nisab_effective_idx ON zakah_nisab_rates (standard, effective_date DESC);

GRANT SELECT ON zakah_nisab_rates TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON zakah_nisab_rates TO barakah_platform;

INSERT INTO zakah_nisab_rates (standard, weight_grams, price_per_gram_kobo, nisab_kobo, effective_date, source_note)
VALUES
  ('gold', 85.00, 10500000, 892500000, '2026-12-01', 'Baseline 85g Gold Nisab benchmark (NGN)'),
  ('silver', 595.00, 160000, 95200000, '2026-12-01', 'Baseline 595g Silver Nisab benchmark (NGN)');

-- 2. Tenant Zakah Settings --------------------------------------------------------------------
CREATE TABLE zakah_settings (
  tenant_id              UUID        PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  nisab_standard         TEXT        NOT NULL DEFAULT 'gold' CHECK (nisab_standard IN ('gold', 'silver')),
  calculation_method     TEXT        NOT NULL DEFAULT 'net_zakatable_assets' CHECK (calculation_method IN (
                           'net_zakatable_assets', 'working_capital', 'manual'
                         )),
  hawl_day_hijri         INTEGER     NOT NULL DEFAULT 1 CHECK (hawl_day_hijri BETWEEN 1 AND 30),
  hawl_month_hijri       INTEGER     NOT NULL DEFAULT 9 CHECK (hawl_month_hijri BETWEEN 1 AND 12),
  rate_bps               INTEGER     NOT NULL DEFAULT 250 CHECK (rate_bps BETWEEN 1 AND 1000),
  accrual_enabled        BOOLEAN     NOT NULL DEFAULT true,
  default_beneficiary_id UUID,
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE zakah_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE zakah_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON zakah_settings FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON zakah_settings FOR ALL TO barakah_platform USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON zakah_settings TO barakah_app;
GRANT SELECT ON zakah_settings TO barakah_platform;

-- 3. Zakah Assessments & Payments -------------------------------------------------------------
CREATE TABLE zakah_assessments (
  id                         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                  UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  assessment_no              TEXT        NOT NULL,
  mode                       TEXT        NOT NULL CHECK (mode IN ('ledger', 'manual')),
  assessment_date            DATE        NOT NULL,
  hijri_date                 TEXT        NOT NULL,
  hijri_year                 INTEGER     NOT NULL,
  nisab_standard             TEXT        NOT NULL CHECK (nisab_standard IN ('gold', 'silver')),
  nisab_kobo                 BIGINT      NOT NULL,
  cash_and_bank_kobo         BIGINT      NOT NULL DEFAULT 0,
  receivables_kobo           BIGINT      NOT NULL DEFAULT 0,
  inventory_kobo             BIGINT      NOT NULL DEFAULT 0,
  short_term_investments_kobo BIGINT     NOT NULL DEFAULT 0,
  deductible_liabilities_kobo BIGINT     NOT NULL DEFAULT 0,
  zakatable_base_kobo        BIGINT      NOT NULL DEFAULT 0,
  rate_bps                   INTEGER     NOT NULL DEFAULT 250,
  zakah_due_kobo             BIGINT      NOT NULL DEFAULT 0,
  paid_kobo                  BIGINT      NOT NULL DEFAULT 0,
  override_reason            TEXT,
  status                     TEXT        NOT NULL DEFAULT 'draft' CHECK (status IN (
                               'draft', 'approved', 'partly_paid', 'paid'
                             )),
  accrual_entry_id           UUID,
  approved_by                UUID        REFERENCES users(id),
  approved_at                TIMESTAMPTZ,
  created_by                 UUID        REFERENCES users(id),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, assessment_no)
);

ALTER TABLE zakah_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE zakah_assessments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON zakah_assessments FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON zakah_assessments FOR ALL TO barakah_platform USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON zakah_assessments TO barakah_app;
GRANT SELECT ON zakah_assessments TO barakah_platform;

CREATE TABLE zakah_payments (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  assessment_id  UUID        NOT NULL,
  amount_kobo    BIGINT      NOT NULL CHECK (amount_kobo > 0),
  paid_date      DATE        NOT NULL,
  method         TEXT        NOT NULL,
  recipient_name TEXT        NOT NULL,
  beneficiary_id UUID,
  notes          TEXT,
  entry_id       UUID,
  created_by     UUID        REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, assessment_id) REFERENCES zakah_assessments(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, id)
);

ALTER TABLE zakah_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE zakah_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON zakah_payments FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON zakah_payments FOR ALL TO barakah_platform USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON zakah_payments TO barakah_app;
GRANT SELECT ON zakah_payments TO barakah_platform;

-- 4. Funds, Donors, Campaigns & Donations -----------------------------------------------------
CREATE TABLE islamic_funds (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code                 TEXT        NOT NULL,
  name                 TEXT        NOT NULL,
  fund_type            TEXT        NOT NULL CHECK (fund_type IN (
                         'zakah', 'sadaqah', 'waqf', 'qard_hasan', 'general_donation', 'grant'
                       )),
  purpose              TEXT        NOT NULL,
  restricted           BOOLEAN     NOT NULL DEFAULT true,
  opening_balance_kobo BIGINT      NOT NULL DEFAULT 0 CHECK (opening_balance_kobo >= 0),
  current_balance_kobo BIGINT      NOT NULL DEFAULT 0 CHECK (current_balance_kobo >= 0),
  account_id           UUID,
  currency             CHAR(3)     NOT NULL DEFAULT 'NGN',
  created_by           UUID        REFERENCES users(id),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts(tenant_id, id),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);

ALTER TABLE islamic_funds ENABLE ROW LEVEL SECURITY;
ALTER TABLE islamic_funds FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON islamic_funds FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON islamic_funds FOR ALL TO barakah_platform USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON islamic_funds TO barakah_app;
GRANT SELECT ON islamic_funds TO barakah_platform;

CREATE TABLE islamic_donors (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  donor_type TEXT        NOT NULL CHECK (donor_type IN ('individual', 'organisation')),
  name       TEXT        NOT NULL,
  email      TEXT,
  phone      TEXT,
  anonymous  BOOLEAN     NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

ALTER TABLE islamic_donors ENABLE ROW LEVEL SECURITY;
ALTER TABLE islamic_donors FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON islamic_donors FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON islamic_donors FOR ALL TO barakah_platform USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON islamic_donors TO barakah_app;
GRANT SELECT ON islamic_donors TO barakah_platform;

CREATE TABLE islamic_campaigns (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  fund_id            UUID        NOT NULL,
  name               TEXT        NOT NULL,
  description        TEXT,
  target_amount_kobo BIGINT      NOT NULL CHECK (target_amount_kobo > 0),
  start_date         DATE        NOT NULL,
  end_date           DATE,
  status             TEXT        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'closed')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, fund_id) REFERENCES islamic_funds(tenant_id, id),
  UNIQUE (tenant_id, id)
);

ALTER TABLE islamic_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE islamic_campaigns FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON islamic_campaigns FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON islamic_campaigns FOR ALL TO barakah_platform USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON islamic_campaigns TO barakah_app;
GRANT SELECT ON islamic_campaigns TO barakah_platform;

CREATE TABLE islamic_donations (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  receipt_no    TEXT        NOT NULL,
  donor_id      UUID,
  fund_id       UUID        NOT NULL,
  campaign_id   UUID,
  amount_kobo   BIGINT      NOT NULL CHECK (amount_kobo > 0),
  donation_date DATE        NOT NULL,
  method        TEXT        NOT NULL,
  notes         TEXT,
  entry_id      UUID,
  created_by    UUID        REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, donor_id) REFERENCES islamic_donors(tenant_id, id),
  FOREIGN KEY (tenant_id, fund_id) REFERENCES islamic_funds(tenant_id, id),
  FOREIGN KEY (tenant_id, campaign_id) REFERENCES islamic_campaigns(tenant_id, id),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, receipt_no)
);

ALTER TABLE islamic_donations ENABLE ROW LEVEL SECURITY;
ALTER TABLE islamic_donations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON islamic_donations FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON islamic_donations FOR ALL TO barakah_platform USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON islamic_donations TO barakah_app;
GRANT SELECT ON islamic_donations TO barakah_platform;

-- 5. Beneficiaries & Fund Disbursements -------------------------------------------------------
CREATE TABLE islamic_beneficiaries (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name           TEXT        NOT NULL,
  category       TEXT        NOT NULL,
  phone          TEXT,
  household_size INTEGER,
  address        TEXT,
  notes          TEXT,
  status         TEXT        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

ALTER TABLE islamic_beneficiaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE islamic_beneficiaries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON islamic_beneficiaries FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON islamic_beneficiaries FOR ALL TO barakah_platform USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON islamic_beneficiaries TO barakah_app;
GRANT SELECT ON islamic_beneficiaries TO barakah_platform;

CREATE TABLE islamic_disbursements (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  disbursement_no   TEXT        NOT NULL,
  fund_id           UUID        NOT NULL,
  beneficiary_id    UUID        NOT NULL,
  amount_kobo       BIGINT      NOT NULL CHECK (amount_kobo > 0),
  purpose           TEXT        NOT NULL,
  disbursement_date DATE        NOT NULL,
  method            TEXT        NOT NULL,
  status            TEXT        NOT NULL DEFAULT 'pending_approval' CHECK (status IN (
                      'pending_approval', 'approved', 'rejected', 'paid'
                    )),
  decision_note     TEXT,
  entry_id          UUID,
  requested_by      UUID        NOT NULL REFERENCES users(id),
  approved_by       UUID        REFERENCES users(id),
  approved_at       TIMESTAMPTZ,
  paid_at           TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (approved_by IS NULL OR approved_by <> requested_by),
  FOREIGN KEY (tenant_id, fund_id) REFERENCES islamic_funds(tenant_id, id),
  FOREIGN KEY (tenant_id, beneficiary_id) REFERENCES islamic_beneficiaries(tenant_id, id),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, disbursement_no)
);

ALTER TABLE islamic_disbursements ENABLE ROW LEVEL SECURITY;
ALTER TABLE islamic_disbursements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON islamic_disbursements FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON islamic_disbursements FOR ALL TO barakah_platform USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON islamic_disbursements TO barakah_app;
GRANT SELECT ON islamic_disbursements TO barakah_platform;

-- 6. Waqf Asset Register & Capital-Preserving Income/Expense/Distribution ---------------------
CREATE TABLE waqf_assets (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_code         TEXT        NOT NULL,
  name               TEXT        NOT NULL,
  asset_type         TEXT        NOT NULL CHECK (asset_type IN ('land', 'building', 'equipment', 'cash_waqf', 'other')),
  capital_value_kobo BIGINT      NOT NULL CHECK (capital_value_kobo > 0),
  purpose            TEXT        NOT NULL,
  acquired_date      DATE        NOT NULL,
  status             TEXT        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, asset_code)
);

ALTER TABLE waqf_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE waqf_assets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON waqf_assets FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON waqf_assets FOR ALL TO barakah_platform USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON waqf_assets TO barakah_app;
GRANT SELECT ON waqf_assets TO barakah_platform;

CREATE TABLE waqf_transactions (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  waqf_asset_id  UUID        NOT NULL,
  txn_type       TEXT        NOT NULL CHECK (txn_type IN ('income', 'expense', 'distribution')),
  amount_kobo    BIGINT      NOT NULL CHECK (amount_kobo > 0),
  txn_date       DATE        NOT NULL,
  description    TEXT        NOT NULL,
  beneficiary_id UUID,
  entry_id       UUID,
  created_by     UUID        REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, waqf_asset_id) REFERENCES waqf_assets(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, beneficiary_id) REFERENCES islamic_beneficiaries(tenant_id, id),
  UNIQUE (tenant_id, id)
);

ALTER TABLE waqf_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE waqf_transactions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON waqf_transactions FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON waqf_transactions FOR ALL TO barakah_platform USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON waqf_transactions TO barakah_app;
GRANT SELECT ON waqf_transactions TO barakah_platform;

-- 7. Qard Hasan Benevolent Loans (Zero Profit / Zero Fee) -------------------------------------
CREATE TABLE qard_hasan_loans (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  loan_no          TEXT        NOT NULL,
  beneficiary_id   UUID        NOT NULL,
  fund_id          UUID,
  principal_kobo   BIGINT      NOT NULL CHECK (principal_kobo > 0),
  repaid_kobo      BIGINT      NOT NULL DEFAULT 0 CHECK (repaid_kobo >= 0),
  tenure_months    INTEGER     NOT NULL CHECK (tenure_months BETWEEN 1 AND 120),
  disbursed_date   DATE        NOT NULL,
  first_due_date   DATE        NOT NULL,
  schedule         JSONB       NOT NULL DEFAULT '[]'::jsonb,
  purpose          TEXT        NOT NULL,
  status           TEXT        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'repaid', 'written_off')),
  entry_id         UUID,
  created_by       UUID        REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, beneficiary_id) REFERENCES islamic_beneficiaries(tenant_id, id),
  FOREIGN KEY (tenant_id, fund_id) REFERENCES islamic_funds(tenant_id, id),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, loan_no)
);

ALTER TABLE qard_hasan_loans ENABLE ROW LEVEL SECURITY;
ALTER TABLE qard_hasan_loans FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON qard_hasan_loans FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON qard_hasan_loans FOR ALL TO barakah_platform USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON qard_hasan_loans TO barakah_app;
GRANT SELECT ON qard_hasan_loans TO barakah_platform;

CREATE TABLE qard_hasan_repayments (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  loan_id     UUID        NOT NULL,
  amount_kobo BIGINT      NOT NULL CHECK (amount_kobo > 0),
  paid_date   DATE        NOT NULL,
  method      TEXT        NOT NULL,
  reference   TEXT,
  entry_id    UUID,
  created_by  UUID        REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, loan_id) REFERENCES qard_hasan_loans(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, id)
);

ALTER TABLE qard_hasan_repayments ENABLE ROW LEVEL SECURITY;
ALTER TABLE qard_hasan_repayments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON qard_hasan_repayments FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON qard_hasan_repayments FOR ALL TO barakah_platform USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON qard_hasan_repayments TO barakah_app;
GRANT SELECT ON qard_hasan_repayments TO barakah_platform;

-- 8. Purification Account Ledger (Non-Shariah Income -> Charity Only) -------------------------
CREATE TABLE purification_entries (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  direction           TEXT        NOT NULL CHECK (direction IN ('inflow', 'disbursement')),
  amount_kobo         BIGINT      NOT NULL CHECK (amount_kobo > 0),
  entry_date          DATE        NOT NULL,
  source_or_recipient TEXT        NOT NULL,
  notes               TEXT        NOT NULL,
  method              TEXT        NOT NULL DEFAULT 'bank_transfer',
  journal_entry_id    UUID,
  created_by          UUID        REFERENCES users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

ALTER TABLE purification_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE purification_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON purification_entries FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON purification_entries FOR ALL TO barakah_platform USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON purification_entries TO barakah_app;
GRANT SELECT ON purification_entries TO barakah_platform;
