-- Plans, subscriptions, billing invoices, payments, webhooks and settlement (PRD BILL-001 to BILL-012, TRD 7.6).

-- ---------- The plan catalogue: global reference data, written only by platform staff and seeding ----------
CREATE TABLE plans (
  id          UUID PRIMARY KEY,
  key         TEXT NOT NULL UNIQUE,                 -- starter-basic, growth-standard, ...
  name        TEXT NOT NULL,
  tier        TEXT NOT NULL CHECK (tier IN ('starter','growth','enterprise','foundation')),
  description TEXT,
  user_limit  INTEGER CHECK (user_limit IS NULL OR user_limit > 0),   -- NULL means unlimited
  modules     TEXT[] NOT NULL,                      -- the modules the plan includes
  features    JSONB NOT NULL DEFAULT '{}',          -- {"multi_currency": true, "api_access": false}
  is_active   BOOLEAN NOT NULL DEFAULT true,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Prices are versioned. A subscriber keeps the version they bought until they change plan (TRD 7.6).
CREATE TABLE plan_versions (
  id                    UUID PRIMARY KEY,
  plan_id               UUID NOT NULL REFERENCES plans(id),
  version               INTEGER NOT NULL,
  monthly_price         BIGINT NOT NULL CHECK (monthly_price >= 0),     -- kobo
  yearly_price          BIGINT NOT NULL CHECK (yearly_price >= 0),
  partner_monthly_price BIGINT NOT NULL CHECK (partner_monthly_price >= 0),
  partner_yearly_price  BIGINT NOT NULL CHECK (partner_yearly_price >= 0),
  is_current            BOOLEAN NOT NULL DEFAULT true,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (plan_id, version)
);
CREATE UNIQUE INDEX plan_versions_one_current_idx ON plan_versions (plan_id) WHERE is_current;

-- ---------- Subscriptions: one per company ----------
CREATE TABLE subscriptions (
  id                   UUID PRIMARY KEY,
  tenant_id            UUID NOT NULL UNIQUE REFERENCES tenants(id),
  plan_version_id      UUID NOT NULL REFERENCES plan_versions(id),
  pending_plan_version_id UUID REFERENCES plan_versions(id),             -- a downgrade that takes effect at renewal
  pending_billing_period  TEXT CHECK (pending_billing_period IN ('monthly','yearly')),
  status               TEXT NOT NULL CHECK (status IN ('trialing','active','past_due','expired','cancelled')),
  billing_period       TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_period IN ('monthly','yearly')),
  trial_ends_at        TIMESTAMPTZ,
  current_period_start TIMESTAMPTZ,
  current_period_end   TIMESTAMPTZ,
  grace_days           INTEGER NOT NULL DEFAULT 7 CHECK (grace_days >= 0),
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT false,
  version              INTEGER NOT NULL DEFAULT 1,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

-- Platform invoices to companies (BILL-011). The number comes from a locked counter so it is gap-free.
CREATE TABLE platform_counters (name TEXT PRIMARY KEY, value BIGINT NOT NULL DEFAULT 0);
INSERT INTO platform_counters (name) VALUES ('billing_invoice');

CREATE TABLE billing_invoices (
  id              UUID PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id),
  number          TEXT NOT NULL UNIQUE,                                   -- BSB-000001
  subscription_id UUID NOT NULL,
  plan_version_id UUID NOT NULL REFERENCES plan_versions(id),
  kind            TEXT NOT NULL CHECK (kind IN ('initial','renewal','upgrade','period_change')),
  billing_period  TEXT NOT NULL CHECK (billing_period IN ('monthly','yearly')),
  amount          BIGINT NOT NULL CHECK (amount >= 0),                    -- kobo, exactly the plan price (or the upgrade difference)
  vat             BIGINT NOT NULL DEFAULT 0 CHECK (vat >= 0),
  partner_amount  BIGINT NOT NULL DEFAULT 0 CHECK (partner_amount >= 0),   -- the partner's share, frozen when the invoice is raised
  total           BIGINT NOT NULL CHECK (total >= 0),
  currency        CHAR(3) NOT NULL DEFAULT 'NGN',
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','void')),
  reference       TEXT NOT NULL UNIQUE,                                   -- sent to the payment provider
  idempotency_key TEXT,
  authorization_url TEXT,                                                 -- the provider's payment page, kept so a retried request returns the same one
  created_by      UUID REFERENCES users(id),
  due_at          TIMESTAMPTZ NOT NULL,
  paid_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (total = amount + vat),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, subscription_id) REFERENCES subscriptions (tenant_id, id)
);
CREATE UNIQUE INDEX billing_invoices_idem_idx ON billing_invoices (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX billing_invoices_tenant_idx ON billing_invoices (tenant_id, created_at DESC);
CREATE INDEX billing_invoices_open_idx ON billing_invoices (created_at) WHERE status = 'open';

CREATE TABLE billing_payments (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  invoice_id    UUID NOT NULL,
  provider      TEXT NOT NULL,
  provider_ref  TEXT NOT NULL,                                            -- the provider's own transaction id
  amount        BIGINT NOT NULL CHECK (amount >= 0),
  currency      CHAR(3) NOT NULL,
  method        TEXT,
  paid_at       TIMESTAMPTZ NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_ref),                                        -- one payment per provider transaction, ever
  UNIQUE (invoice_id),                                                    -- and one payment per invoice
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES billing_invoices (tenant_id, id)
);

-- What the distribution partner and agents are owed, frozen at the moment of payment so later price changes never alter it.
CREATE TABLE settlements (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id),
  payment_id        UUID NOT NULL UNIQUE,
  plan_version_id   UUID NOT NULL REFERENCES plan_versions(id),
  amount_paid       BIGINT NOT NULL,
  partner_amount    BIGINT NOT NULL,
  net_amount        BIGINT NOT NULL,
  referral_code     TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, payment_id) REFERENCES billing_payments (tenant_id, id)
);

-- Reminders already sent, so none is ever sent twice (BILL-008).
CREATE TABLE billing_reminders (
  tenant_id  UUID NOT NULL REFERENCES tenants(id),
  kind       TEXT NOT NULL,                       -- trial_14, trial_7, trial_3, trial_1, expired_1, expired_7, renewal_14, ...
  anchor     DATE NOT NULL,                       -- the trial end or period end the reminder is about
  sent_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kind, anchor)
);

-- Raw provider webhooks, stored once each (TRD 7.6). No company yet: it is found by the invoice reference.
CREATE TABLE payment_provider_events (
  id           UUID PRIMARY KEY,
  provider     TEXT NOT NULL,
  event_key    TEXT NOT NULL,                     -- the provider's event and transaction identity
  event_type   TEXT NOT NULL,
  payload      JSONB NOT NULL,
  status       TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','processed','ignored','rejected','failed')),
  note         TEXT,
  received_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ,
  UNIQUE (provider, event_key)
);

-- ---------- Row-level security ----------
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['subscriptions','billing_invoices','billing_payments','settlements','billing_reminders']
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

-- The background worker finds subscriptions that need a state change or a reminder, across companies, but cannot read their data.
CREATE POLICY worker_scan ON subscriptions FOR SELECT TO barakah_worker USING (true);
CREATE POLICY worker_scan ON billing_invoices FOR SELECT TO barakah_worker USING (true);

-- ---------- Grants ----------
GRANT SELECT ON plans, plan_versions TO barakah_app, barakah_platform;
GRANT INSERT, UPDATE ON plans, plan_versions TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON subscriptions TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON billing_invoices TO barakah_app;
GRANT SELECT, INSERT ON billing_payments, settlements, billing_reminders TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON platform_counters TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON payment_provider_events TO barakah_app;
GRANT SELECT ON subscriptions, billing_invoices TO barakah_worker;
GRANT SELECT ON plans, plan_versions TO barakah_worker;
