-- Potential customers (prospects) captured before they are qualified and converted into sales pipeline leads.
CREATE TABLE crm_prospects (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id),
  name              TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 200),
  company           TEXT,
  phone             TEXT,
  email             TEXT,
  source_id         UUID REFERENCES lead_sources(id) ON DELETE SET NULL,
  owner_id          UUID REFERENCES users(id),
  notes             TEXT,
  converted_lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
  converted_at      TIMESTAMPTZ,
  created_by        UUID REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX crm_prospects_tenant_status_idx
  ON crm_prospects (tenant_id, converted_at NULLS FIRST, created_at DESC);

ALTER TABLE crm_prospects ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_prospects FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm_prospects FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON crm_prospects FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON crm_prospects TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON crm_prospects TO barakah_app;
