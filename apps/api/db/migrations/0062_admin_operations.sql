-- Milestone 5 PRD Module 15: Platform Admin Console Operations
-- Plans, Settlement Batches, Agents/Commissions/Payouts, Support Tickets & Access Grants,
-- Broadcasts, and Platform Settings.

-- 1. Ensure platform grants on plan tables -----------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON plans, plan_versions TO barakah_platform;

-- 2. Platform Agents & Payouts (platform-wide) ------------------------------------------------
CREATE TABLE platform_agents (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name              TEXT        NOT NULL,
  email             TEXT        NOT NULL UNIQUE,
  phone             TEXT,
  referral_code     TEXT        NOT NULL UNIQUE,
  code_locked       BOOLEAN     NOT NULL DEFAULT false,
  commission_bps    INTEGER     NOT NULL DEFAULT 1000 CHECK (commission_bps BETWEEN 0 AND 5000),
  status            TEXT        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  bank_name         TEXT,
  bank_account_no   TEXT,
  bank_account_name TEXT,
  created_by        UUID        REFERENCES platform_users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON platform_agents TO barakah_platform;

CREATE TABLE agent_payouts (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id       UUID        NOT NULL REFERENCES platform_agents(id) ON DELETE CASCADE,
  amount_kobo    BIGINT      NOT NULL CHECK (amount_kobo > 0),
  bank_reference TEXT,
  status         TEXT        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'paid', 'rejected')),
  notes          TEXT,
  requested_by   UUID        REFERENCES platform_users(id),
  approved_by    UUID        REFERENCES platform_users(id),
  approved_at    TIMESTAMPTZ,
  paid_at        TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX agent_payouts_agent_idx ON agent_payouts (agent_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON agent_payouts TO barakah_platform;

-- 3. Settlement Batches (platform-wide) -------------------------------------------------------
CREATE TABLE settlement_batches (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  period_year         INTEGER     NOT NULL CHECK (period_year BETWEEN 2020 AND 2100),
  period_month        INTEGER     NOT NULL CHECK (period_month BETWEEN 1 AND 12),
  gross_amount_kobo   BIGINT      NOT NULL DEFAULT 0,
  partner_amount_kobo BIGINT      NOT NULL DEFAULT 0,
  net_amount_kobo     BIGINT      NOT NULL DEFAULT 0,
  payment_count       INTEGER     NOT NULL DEFAULT 0,
  anomalies_count     INTEGER     NOT NULL DEFAULT 0,
  status              TEXT        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved')),
  notes               TEXT,
  approved_by         UUID        REFERENCES platform_users(id),
  approved_at         TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (period_year, period_month)
);

GRANT SELECT, INSERT, UPDATE ON settlement_batches TO barakah_platform;

-- 4. Platform Broadcasts (platform-wide) ------------------------------------------------------
CREATE TABLE platform_broadcasts (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  title           TEXT        NOT NULL,
  body            TEXT        NOT NULL,
  channel         TEXT        NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app', 'email', 'both')),
  audience_filter JSONB       NOT NULL DEFAULT '{}'::jsonb,
  status          TEXT        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent')),
  recipient_count INTEGER     NOT NULL DEFAULT 0,
  delivered_count INTEGER     NOT NULL DEFAULT 0,
  failed_count    INTEGER     NOT NULL DEFAULT 0,
  created_by      UUID        REFERENCES platform_users(id),
  sent_by         UUID        REFERENCES platform_users(id),
  sent_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON platform_broadcasts TO barakah_platform;

-- 5. Platform Settings (singleton id = 1) -----------------------------------------------------
CREATE TABLE platform_settings (
  id                        INTEGER     PRIMARY KEY CHECK (id = 1),
  platform_name             TEXT        NOT NULL DEFAULT 'Barakah Suite',
  support_email             TEXT        NOT NULL DEFAULT 'support@barakahsuite.com',
  default_trial_days        INTEGER     NOT NULL DEFAULT 14 CHECK (default_trial_days BETWEEN 0 AND 90),
  default_grace_days        INTEGER     NOT NULL DEFAULT 7 CHECK (default_grace_days BETWEEN 0 AND 30),
  default_partner_share_bps INTEGER     NOT NULL DEFAULT 2000 CHECK (default_partner_share_bps BETWEEN 0 AND 5000),
  maintenance_mode          BOOLEAN     NOT NULL DEFAULT false,
  updated_by                UUID        REFERENCES platform_users(id),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO platform_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

GRANT SELECT, UPDATE ON platform_settings TO barakah_platform;
GRANT SELECT ON platform_settings TO barakah_app;

-- 6. Agent Commissions (tenant-scoped -> forced RLS + tenant_isolation, no grants to app) -----
CREATE TABLE agent_commissions (
  id                     UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id               UUID        NOT NULL REFERENCES platform_agents(id) ON DELETE CASCADE,
  tenant_id              UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  payment_id             UUID,
  gross_amount_kobo      BIGINT      NOT NULL CHECK (gross_amount_kobo >= 0),
  commission_bps         INTEGER     NOT NULL CHECK (commission_bps BETWEEN 0 AND 5000),
  commission_amount_kobo BIGINT      NOT NULL CHECK (commission_amount_kobo >= 0),
  status                 TEXT        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'paid', 'reversed')),
  notes                  TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX agent_commissions_agent_idx ON agent_commissions (agent_id, status, created_at DESC);

ALTER TABLE agent_commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_commissions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agent_commissions FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON agent_commissions FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON agent_commissions TO barakah_platform;

-- 7. Support Tickets, Messages & Time-Limited Support Access Grants (forced RLS) --------------
CREATE TABLE support_tickets (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_no   TEXT        NOT NULL UNIQUE,
  tenant_id   UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subject     TEXT        NOT NULL,
  category    TEXT        NOT NULL DEFAULT 'general' CHECK (category IN (
                'general', 'billing', 'technical', 'kyc', 'funding', 'vendor'
              )),
  priority    TEXT        NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status      TEXT        NOT NULL DEFAULT 'open' CHECK (status IN (
                'open', 'in_progress', 'waiting_customer', 'resolved', 'closed'
              )),
  assigned_to UUID        REFERENCES platform_users(id),
  created_by  UUID        REFERENCES users(id),
  resolved_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX support_tickets_status_idx ON support_tickets (status, priority, created_at DESC);

ALTER TABLE support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_tickets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON support_tickets FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON support_tickets FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON support_tickets TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON support_tickets TO barakah_platform;

CREATE TABLE support_ticket_messages (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id       UUID        NOT NULL,
  tenant_id       UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sender_type     TEXT        NOT NULL CHECK (sender_type IN ('tenant', 'staff')),
  sender_name     TEXT        NOT NULL,
  sender_user_id  UUID        REFERENCES users(id),
  sender_staff_id UUID        REFERENCES platform_users(id),
  body            TEXT        NOT NULL,
  is_internal     BOOLEAN     NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, ticket_id) REFERENCES support_tickets (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX support_ticket_messages_ticket_idx ON support_ticket_messages (ticket_id, created_at ASC);

ALTER TABLE support_ticket_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_ticket_messages FORCE ROW LEVEL SECURITY;
-- Single tenant_isolation policy enforces both tenant scope and hides internal staff notes from tenant role
CREATE POLICY tenant_isolation ON support_ticket_messages FOR ALL TO barakah_app
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND is_internal = false
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND is_internal = false
  );
CREATE POLICY platform_all ON support_ticket_messages FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON support_ticket_messages TO barakah_app;
GRANT SELECT, INSERT ON support_ticket_messages TO barakah_platform;

CREATE TABLE support_access_grants (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  staff_id   UUID        NOT NULL REFERENCES platform_users(id),
  staff_name TEXT        NOT NULL,
  reason     TEXT        NOT NULL,
  scope      TEXT        NOT NULL DEFAULT 'read_only' CHECK (scope IN ('read_only')),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_by UUID        REFERENCES platform_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX support_access_grants_active_idx ON support_access_grants (tenant_id, expires_at DESC);

ALTER TABLE support_access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_access_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON support_access_grants FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON support_access_grants FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT ON support_access_grants TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON support_access_grants TO barakah_platform;
