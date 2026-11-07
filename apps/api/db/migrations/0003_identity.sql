-- Identity and tenant provisioning (TRD 5.2, 5.6, 7.5, 11.2).

-- ---------- Users: credentials, verification, lockout, two-factor ----------
ALTER TABLE users
  ADD COLUMN name               TEXT        NOT NULL DEFAULT '',
  ADD COLUMN phone              TEXT,
  ADD COLUMN status             TEXT        NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  ADD COLUMN email_verified_at  TIMESTAMPTZ,
  ADD COLUMN failed_login_count INTEGER     NOT NULL DEFAULT 0,
  ADD COLUMN locked_until       TIMESTAMPTZ,
  ADD COLUMN totp_secret_enc    TEXT,                       -- AES-256-GCM, never plaintext
  ADD COLUMN totp_enabled_at    TIMESTAMPTZ,
  ADD COLUMN totp_last_step     BIGINT,                     -- last accepted 30-second step: a code can never be replayed
  ADD COLUMN recovery_codes     TEXT[]      NOT NULL DEFAULT '{}'; -- sha256 hashes, each usable once

-- ---------- Tenant profile ----------
ALTER TABLE tenants
  ADD COLUMN plan_key        TEXT,
  ADD COLUMN trial_ends_at   TIMESTAMPTZ,
  ADD COLUMN base_currency   CHAR(3)  NOT NULL DEFAULT 'NGN',
  ADD COLUMN fiscal_year_start_month SMALLINT NOT NULL DEFAULT 1 CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
  ADD COLUMN category        TEXT,
  ADD COLUMN address         TEXT,
  ADD COLUMN state           TEXT,
  ADD COLUMN country         CHAR(2)  NOT NULL DEFAULT 'NG',
  ADD COLUMN phone           TEXT,
  ADD COLUMN email           TEXT,
  ADD COLUMN referral_code   TEXT;

-- ---------- Roles (permissions arrive in the access-control slice) ----------
CREATE TABLE roles (
  id         UUID PRIMARY KEY,
  tenant_id  UUID NOT NULL REFERENCES tenants(id),
  key        TEXT NOT NULL,
  name       TEXT NOT NULL,
  is_system  BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, key),
  UNIQUE (tenant_id, id)
);
ALTER TABLE tenant_users ADD COLUMN role_id UUID, ADD COLUMN branch_ids UUID[], ADD COLUMN last_used_at TIMESTAMPTZ;
ALTER TABLE tenant_users ADD CONSTRAINT tenant_users_role_fk FOREIGN KEY (tenant_id, role_id) REFERENCES roles (tenant_id, id);

CREATE TABLE tenant_settings (
  tenant_id            UUID PRIMARY KEY REFERENCES tenants(id),
  negative_stock_policy TEXT NOT NULL DEFAULT 'block' CHECK (negative_stock_policy IN ('block','warn','allow')),
  settings             JSONB NOT NULL DEFAULT '{}',
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- User-level tables (no tenant_id: a token belongs to a person, not a company) ----------
CREATE TABLE refresh_tokens (
  id               UUID PRIMARY KEY,
  user_id          UUID NOT NULL REFERENCES users(id),
  family_id        UUID NOT NULL,                       -- one login session; reuse of a rotated token kills the family
  token_hash       TEXT NOT NULL UNIQUE,                -- sha256 of the token, never the token itself
  active_tenant_id UUID,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at       TIMESTAMPTZ NOT NULL,
  rotated_at       TIMESTAMPTZ,
  revoked_at       TIMESTAMPTZ,
  user_agent       TEXT,
  ip               TEXT
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id, family_id);

CREATE TABLE email_tokens (
  id          UUID PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id),
  purpose     TEXT NOT NULL CHECK (purpose IN ('verify_email','reset_password')),
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX email_tokens_user_idx ON email_tokens (user_id, purpose);

-- Makes sign-up safe to retry: the same request id never creates a second account or company.
CREATE TABLE signup_requests (
  request_id  UUID PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id),     -- the company is found through this person's memberships
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Row-level security ----------
-- Standard isolation for the new tenant tables.
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['roles','tenant_settings']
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

-- A signed-in person can list their own memberships and the companies they belong to, before any company is chosen.
-- Read-only: writes still need the company context.
-- These three policies apply only while NO company is selected. Inside a company, a query sees that company and nothing else,
-- so a person's other memberships can never leak into, or be mistaken for, the current company's data.
CREATE POLICY own_memberships ON tenant_users FOR SELECT TO barakah_app
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
         AND NULLIF(current_setting('app.tenant_id', true), '') IS NULL);
CREATE POLICY member_roles ON roles FOR SELECT TO barakah_app
  USING (EXISTS (SELECT 1 FROM tenant_users tu WHERE tu.tenant_id = roles.tenant_id AND tu.role_id = roles.id
                 AND tu.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
         AND NULLIF(current_setting('app.tenant_id', true), '') IS NULL);
CREATE POLICY member_tenants ON tenants FOR SELECT TO barakah_app
  USING (EXISTS (SELECT 1 FROM tenant_users tu WHERE tu.tenant_id = tenants.id
                 AND tu.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
         AND NULLIF(current_setting('app.tenant_id', true), '') IS NULL);

-- Users hold password hashes and two-factor secrets, so they are protected too (TRD 11.3):
-- a request sees its own row, or the one row matching the e-mail being signed in, or colleagues in the current company.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY self_or_sign_in ON users FOR ALL TO barakah_app
  USING (id = NULLIF(current_setting('app.user_id', true), '')::uuid
         OR lower(email) = NULLIF(lower(current_setting('app.auth_email', true)), ''))
  WITH CHECK (id = NULLIF(current_setting('app.user_id', true), '')::uuid);
CREATE POLICY colleagues_read ON users FOR SELECT TO barakah_app
  USING (EXISTS (SELECT 1 FROM tenant_users tu WHERE tu.user_id = users.id));
CREATE POLICY platform_read ON users FOR SELECT TO barakah_platform USING (true);

-- ---------- Grants ----------
GRANT SELECT, INSERT, UPDATE ON refresh_tokens, email_tokens TO barakah_app;
GRANT SELECT, INSERT ON signup_requests TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON roles TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON tenant_settings TO barakah_app;
