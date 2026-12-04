-- Comprehensive PRD Wave 1 & 2:
-- Dynamic Mtech Admin Roles (8.16), Linked Accounts Revoke (8.10),
-- Zakah Foundations & Remittances (8.13/8.14), Takaful Providers & Policies (6.12/8.13),
-- Halal Contracts (6.12), Suppliers Bank Accounts (6.2.11), and Tax Rates (6.2.9).

-- 1. Dynamic Mtech Admin Roles (8.16) ---------------------------------------------------------
CREATE TABLE platform_roles (
  key         TEXT        PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name        TEXT        NOT NULL,
  description TEXT,
  permissions TEXT[]      NOT NULL DEFAULT '{}',
  is_system   BOOLEAN     NOT NULL DEFAULT false,
  is_active   BOOLEAN     NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON platform_roles TO barakah_platform;

INSERT INTO platform_roles (key, name, description, permissions, is_system)
VALUES
  (
    'super_admin',
    'Super admin',
    'Full platform governance, roles, overrides, and staff management',
    ARRAY[
      'companies:read','companies:people','companies:billing','companies:activity',
      'companies:status','companies:close','subscriptions:manage','support:act',
      'support:reset2fa','notes:write','bulk:email','approvals:decide','kyc:review',
      'partners:read','funding:review','funding:approve_override','plans:manage',
      'finance:read','agents:manage','support:tickets','broadcasts:send','settings:manage'
    ],
    true
  ),
  (
    'support',
    'Support',
    'Support tickets, customer operations, broadcasts, and logged read-only support access',
    ARRAY[
      'companies:read','companies:people','companies:activity','companies:status',
      'companies:close','support:act','support:reset2fa','notes:write','bulk:email',
      'support:tickets','broadcasts:send'
    ],
    true
  ),
  (
    'finance',
    'Finance',
    'Billing settlements, subscriptions, partner referrals, financing, and agent payouts',
    ARRAY[
      'companies:read','companies:billing','subscriptions:manage','notes:write',
      'partners:read','funding:review','finance:read','agents:manage'
    ],
    true
  ),
  (
    'kyc_reviewer',
    'KYC reviewer',
    'Identity verification, business registration, and compliance document review',
    ARRAY['companies:read','kyc:review','notes:write'],
    true
  ),
  (
    'admin',
    'Admin',
    'General platform administration within assigned operational permissions',
    ARRAY[
      'companies:read','companies:people','companies:activity','companies:status',
      'kyc:review','support:tickets','broadcasts:send','notes:write'
    ],
    false
  ),
  (
    'accountant',
    'Accountant',
    'Platform financial reporting, Zakah remittance review, and invoice reconciliation',
    ARRAY['companies:read','companies:billing','finance:read','partners:read','funding:review'],
    false
  ),
  (
    'finance_specialist',
    'Finance Specialist',
    'Settlement verification, linked accounts oversight, and payout review',
    ARRAY['companies:read','companies:billing','finance:read','agents:manage','funding:review'],
    false
  ),
  (
    'implementation_officer',
    'Implementation Officer',
    'Tenant onboarding, setup support, and KYC document guidance',
    ARRAY['companies:read','companies:people','kyc:review','support:tickets','notes:write'],
    false
  ),
  (
    'customer_service',
    'Customer Service',
    'Support ticket triage, customer responses, and account assistance',
    ARRAY['companies:read','companies:people','support:act','support:tickets','notes:write'],
    false
  ),
  (
    'marketing_manager',
    'Marketing Manager',
    'Broadcast campaigns, plan visibility, and partner outreach',
    ARRAY['companies:read','broadcasts:send','plans:manage'],
    false
  ),
  (
    'affiliate_manager',
    'Affiliate Manager',
    'Field and referral agent onboarding, commissions, and leaderboard management',
    ARRAY['companies:read','partners:read','agents:manage'],
    false
  )
ON CONFLICT (key) DO NOTHING;

ALTER TABLE platform_users DROP CONSTRAINT IF EXISTS platform_users_role_check;
ALTER TABLE platform_users ADD CONSTRAINT platform_users_role_fk FOREIGN KEY (role) REFERENCES platform_roles(key);

-- 2. Allow platform staff to revoke/unlink tenant bank_accounts (audit-logged) ----------------
CREATE POLICY platform_update_bank_accounts ON bank_accounts FOR UPDATE TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT UPDATE (is_active, updated_at) ON bank_accounts TO barakah_platform;

-- 3. Zakah Foundations (platform-wide) & Zakah Remittances (tenant-scoped) --------------------
CREATE TABLE zakah_foundations (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name              TEXT        NOT NULL,
  registration_no   TEXT,
  email             TEXT,
  phone             TEXT,
  bank_name         TEXT        NOT NULL,
  bank_account_no   TEXT        NOT NULL,
  bank_account_name TEXT        NOT NULL,
  status            TEXT        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT ON zakah_foundations TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON zakah_foundations TO barakah_platform;

INSERT INTO zakah_foundations (name, registration_no, email, bank_name, bank_account_no, bank_account_name)
VALUES
  (
    'Zakat and Sadaqat Foundation (Nigeria)',
    'CAC-IT-19201',
    'info@zakatandsadaqat.org.ng',
    'Jaiz Bank',
    '0001234567',
    'Zakat & Sadaqat Foundation'
  ),
  (
    'Jaiz Charity & Development Foundation',
    'CAC-IT-55410',
    'hello@jaizfoundation.org.ng',
    'Jaiz Bank',
    '0007654321',
    'Jaiz Charity Foundation'
  );

CREATE TABLE zakah_remittances (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  assessment_id      UUID,
  assessment_no      TEXT        NOT NULL,
  foundation_id      UUID        NOT NULL REFERENCES zakah_foundations(id),
  amount_kobo        BIGINT      NOT NULL CHECK (amount_kobo > 0),
  zakah_due_kobo     BIGINT      NOT NULL DEFAULT 0 CHECK (zakah_due_kobo >= 0),
  method             TEXT        NOT NULL CHECK (method IN ('bank_transfer', 'cash', 'cheque')),
  payment_date       DATE        NOT NULL,
  hijri_year         INTEGER     NOT NULL,
  evidence_reference TEXT,
  status             TEXT        NOT NULL DEFAULT 'pending' CHECK (status IN (
                       'pending', 'paid_awaiting_approval', 'approved', 'rejected'
                     )),
  recorded_by        UUID        REFERENCES users(id),
  approved_by        UUID        REFERENCES platform_users(id),
  approved_at        TIMESTAMPTZ,
  decision_note      TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX zakah_remittances_status_idx ON zakah_remittances (status, created_at DESC);

ALTER TABLE zakah_remittances ENABLE ROW LEVEL SECURITY;
ALTER TABLE zakah_remittances FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON zakah_remittances FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON zakah_remittances FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON zakah_remittances TO barakah_app;
GRANT SELECT, UPDATE ON zakah_remittances TO barakah_platform;

-- 4. Takaful Providers, Takaful Policies & Halal Contracts ------------------------------------
CREATE TABLE takaful_providers (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT        NOT NULL,
  license_no    TEXT,
  contact_email TEXT,
  contact_phone TEXT,
  website       TEXT,
  status        TEXT        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT ON takaful_providers TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON takaful_providers TO barakah_platform;

INSERT INTO takaful_providers (name, license_no, contact_email, website)
VALUES
  ('Jaiz Takaful Insurance Ltd', 'NAICOM-TAK-001', 'support@jaiztakaful.ng', 'https://jaiztakaful.ng'),
  ('Noor Takaful Insurance Ltd', 'NAICOM-TAK-002', 'info@noortakaful.ng', 'https://noortakaful.ng');

CREATE TABLE takaful_policies (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_id          UUID        NOT NULL REFERENCES takaful_providers(id),
  policy_no            TEXT        NOT NULL,
  programme_name       TEXT        NOT NULL,
  coverage_type        TEXT        NOT NULL CHECK (coverage_type IN (
                         'general', 'family', 'motor', 'marine', 'fire', 'cargo', 'micro'
                       )),
  contribution_kobo    BIGINT      NOT NULL CHECK (contribution_kobo >= 0),
  coverage_amount_kobo BIGINT      NOT NULL CHECK (coverage_amount_kobo >= 0),
  start_date           DATE        NOT NULL,
  end_date             DATE        NOT NULL,
  status               TEXT        NOT NULL DEFAULT 'active' CHECK (status IN (
                         'draft', 'active', 'expired', 'cancelled'
                       )),
  notes                TEXT,
  created_by           UUID        REFERENCES users(id),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, policy_no)
);

ALTER TABLE takaful_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE takaful_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON takaful_policies FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON takaful_policies FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON takaful_policies TO barakah_app;
GRANT SELECT ON takaful_policies TO barakah_platform;

CREATE TABLE halal_contracts (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contract_no       TEXT        NOT NULL,
  title             TEXT        NOT NULL,
  contract_type     TEXT        NOT NULL CHECK (contract_type IN (
                      'murabahah', 'ijarah', 'mudarabah', 'musharakah',
                      'istisna', 'salam', 'wakalah', 'qard_hasan'
                    )),
  counterparty_name TEXT        NOT NULL,
  amount_kobo       BIGINT      NOT NULL CHECK (amount_kobo >= 0),
  start_date        DATE        NOT NULL,
  end_date          DATE,
  terms_summary     TEXT        NOT NULL,
  shariah_reviewed  BOOLEAN     NOT NULL DEFAULT false,
  status            TEXT        NOT NULL DEFAULT 'draft' CHECK (status IN (
                      'draft', 'under_review', 'approved', 'active', 'completed', 'terminated'
                    )),
  created_by        UUID        REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, contract_no)
);

ALTER TABLE halal_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE halal_contracts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON halal_contracts FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON halal_contracts FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON halal_contracts TO barakah_app;
GRANT SELECT ON halal_contracts TO barakah_platform;

-- 5. Suppliers Bank Accounts (6.2.11) & Tenant Tax Rates (6.2.9) ----------------------------
CREATE TABLE supplier_bank_accounts (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contact_id     UUID        NOT NULL,
  bank_name      TEXT        NOT NULL,
  account_name   TEXT        NOT NULL,
  account_number TEXT        NOT NULL CHECK (account_number ~ '^[0-9]{6,20}$'),
  bank_code      TEXT,
  is_verified    BOOLEAN     NOT NULL DEFAULT false,
  is_preferred   BOOLEAN     NOT NULL DEFAULT false,
  status         TEXT        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_by     UUID        REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id)
);

ALTER TABLE supplier_bank_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE supplier_bank_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON supplier_bank_accounts FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON supplier_bank_accounts FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, UPDATE ON supplier_bank_accounts TO barakah_app;
GRANT SELECT ON supplier_bank_accounts TO barakah_platform;

CREATE TABLE tax_rates (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code       TEXT        NOT NULL,
  name       TEXT        NOT NULL,
  tax_type   TEXT        NOT NULL CHECK (tax_type IN ('vat', 'wht', 'cit', 'edt', 'other')),
  rate_bps   INTEGER     NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
  is_default BOOLEAN     NOT NULL DEFAULT false,
  is_active  BOOLEAN     NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);

ALTER TABLE tax_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax_rates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tax_rates FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON tax_rates FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, UPDATE ON tax_rates TO barakah_app;
GRANT SELECT ON tax_rates TO barakah_platform;
