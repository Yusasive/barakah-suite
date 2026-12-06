-- FEAT-05: API keys and outgoing webhooks for businesses on plans with API access.

-- A key acts for the member who created it, never beyond their permissions, and only within its scopes.
-- Only a hash of the secret is kept; the full key is shown once, when it is made.
CREATE TABLE api_keys (
  id           UUID        PRIMARY KEY,
  tenant_id    UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name         TEXT        NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  prefix       TEXT        NOT NULL,                       -- the start of the key, shown so it can be recognised
  secret_hash  TEXT        NOT NULL,                       -- sha256 of the whole key
  scopes       TEXT[]      NOT NULL CHECK (cardinality(scopes) > 0),
  created_by   UUID        NOT NULL REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ,
  revoked_by   UUID        REFERENCES users(id)
);
CREATE INDEX api_keys_tenant_idx ON api_keys (tenant_id, created_at DESC);

-- Where a business wants to be told about events. The signing secret is kept encrypted, as it is needed to sign.
CREATE TABLE webhook_endpoints (
  id           UUID        PRIMARY KEY,
  tenant_id    UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  url          TEXT        NOT NULL CHECK (length(url) <= 500),
  description  TEXT        CHECK (length(description) <= 200),
  events       TEXT[]      NOT NULL CHECK (cardinality(events) > 0),
  secret_enc   TEXT        NOT NULL,
  is_active    BOOLEAN     NOT NULL DEFAULT true,
  created_by   UUID        NOT NULL REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at   TIMESTAMPTZ
);
CREATE INDEX webhook_endpoints_tenant_idx ON webhook_endpoints (tenant_id) WHERE deleted_at IS NULL;

-- One row per event sent to one endpoint: what was sent, and how each try went. Retries ride the outbox.
CREATE TABLE webhook_deliveries (
  id             UUID        PRIMARY KEY,
  tenant_id      UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  endpoint_id    UUID        NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
  event          TEXT        NOT NULL,
  payload        JSONB       NOT NULL,
  status         TEXT        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'failed')),
  attempts       INT         NOT NULL DEFAULT 0,
  last_status    INT,
  last_error     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_attempt_at TIMESTAMPTZ,
  delivered_at   TIMESTAMPTZ
);
CREATE INDEX webhook_deliveries_endpoint_idx ON webhook_deliveries (tenant_id, endpoint_id, created_at DESC);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['api_keys', 'webhook_endpoints', 'webhook_deliveries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I FOR ALL TO barakah_app
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    EXECUTE format('CREATE POLICY platform_read ON %I FOR SELECT TO barakah_platform USING (true)', t);
    EXECUTE format('GRANT SELECT ON %I TO barakah_platform', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON api_keys, webhook_endpoints, webhook_deliveries TO barakah_app;
