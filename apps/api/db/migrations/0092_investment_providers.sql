-- Ethical investment providers: a directory Barakah staff keep (fund managers, banks, Sukuk issuers), and the
-- referrals a business sends when it wants to invest with one. No provider is connected by API yet; a provider is
-- shown as directory only, taking referrals, or connected once an agreement and an API are in place.
CREATE TABLE investment_providers (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name               TEXT        NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 160),
  kind               TEXT        NOT NULL CHECK (kind IN ('fund_manager', 'bank', 'sukuk_issuer', 'takaful', 'other')),
  regulator          TEXT,
  licence_no         TEXT,
  shariah_board      TEXT,
  description        TEXT,
  website            TEXT,
  contact_email      TEXT,
  products           JSONB       NOT NULL DEFAULT '[]',
  integration_status TEXT        NOT NULL DEFAULT 'directory'
                       CHECK (integration_status IN ('directory', 'referral', 'connected')),
  is_active          BOOLEAN     NOT NULL DEFAULT true,
  sort_order         INTEGER     NOT NULL DEFAULT 0,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX investment_providers_name_idx ON investment_providers (lower(btrim(name)));
GRANT SELECT ON investment_providers TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON investment_providers TO barakah_platform;

CREATE TABLE investment_referrals (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_id   UUID        NOT NULL REFERENCES investment_providers(id),
  product       TEXT,
  amount_kobo   BIGINT      CHECK (amount_kobo IS NULL OR amount_kobo > 0),
  contact_name  TEXT        NOT NULL,
  contact_phone TEXT,
  contact_email TEXT,
  message       TEXT,
  status        TEXT        NOT NULL DEFAULT 'sent'
                  CHECK (status IN ('sent', 'passed_on', 'in_touch', 'invested', 'closed')),
  staff_note    TEXT,
  created_by    UUID        REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX investment_referrals_tenant_idx ON investment_referrals (tenant_id, created_at DESC);
ALTER TABLE investment_referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE investment_referrals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON investment_referrals FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON investment_referrals FOR ALL TO barakah_platform
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON investment_referrals TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON investment_referrals TO barakah_platform;
