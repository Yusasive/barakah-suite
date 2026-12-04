CREATE TABLE tenant_logos (
  tenant_id  UUID PRIMARY KEY REFERENCES tenants(id),
  mime       TEXT NOT NULL CHECK (mime IN ('image/png', 'image/jpeg')),
  content    BYTEA NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 524288),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES users(id)
);
ALTER TABLE tenant_logos ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_logos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_logos FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_logos TO barakah_app;
