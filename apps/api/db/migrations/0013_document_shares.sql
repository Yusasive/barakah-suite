-- Links that let a customer see an invoice without an account (ACC-048). The link is the credential: only a hash of it is stored.
CREATE TABLE document_shares (
  id             UUID PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id),
  invoice_id     UUID NOT NULL,
  token_hash     TEXT NOT NULL UNIQUE,                 -- sha256 of the token, never the token
  expires_at     TIMESTAMPTZ NOT NULL,
  revoked_at     TIMESTAMPTZ,
  view_count     INTEGER NOT NULL DEFAULT 0,
  last_viewed_at TIMESTAMPTZ,
  created_by     UUID REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES sales_invoices (tenant_id, id)
);
CREATE INDEX document_shares_invoice_idx ON document_shares (tenant_id, invoice_id);

ALTER TABLE document_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_shares FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON document_shares FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON document_shares FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON document_shares TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON document_shares TO barakah_app;
