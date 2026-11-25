-- Milestone 4 Slice 4: CRM (PRD CRM-001 .. CRM-008).
-- One unified contacts table serves CRM and Accounting: CRM adds type, tags, notes, owner and an E.164 phone.

-- 1. Extend contacts ---------------------------------------------------------
ALTER TABLE contacts
  ADD COLUMN contact_type TEXT NOT NULL DEFAULT 'company' CHECK (contact_type IN ('person', 'company')),
  ADD COLUMN tags         TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN notes        TEXT,
  ADD COLUMN owner_id     UUID REFERENCES users(id),
  ADD COLUMN phone_e164   TEXT;

CREATE INDEX contacts_owner_idx ON contacts (tenant_id, owner_id) WHERE owner_id IS NOT NULL;
CREATE INDEX contacts_tags_idx  ON contacts USING GIN (tags);

-- Nigerian local numbers (0803...) become +234803... ; numbers that cannot be read stay NULL (the original text is kept in phone).
UPDATE contacts SET phone_e164 = '+234' || substr(phone_digits, 2) WHERE phone_digits ~ '^0[0-9]{10}$';

-- 2. Lead sources -----------------------------------------------------------
CREATE TABLE lead_sources (
  id         UUID PRIMARY KEY,
  tenant_id  UUID NOT NULL REFERENCES tenants(id),
  name       TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 60),
  is_active  BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX lead_sources_name_live ON lead_sources (tenant_id, lower(btrim(name))) WHERE is_active;

ALTER TABLE lead_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_sources FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON lead_sources FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON lead_sources FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON lead_sources TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON lead_sources TO barakah_app;

-- 3. Leads ------------------------------------------------------------------
CREATE TABLE leads (
  id                   UUID PRIMARY KEY,
  tenant_id            UUID NOT NULL REFERENCES tenants(id),
  title                TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 200),
  contact_id           UUID,
  prospect_name        TEXT,
  prospect_phone       TEXT,
  prospect_email       TEXT,
  source_id            UUID,
  stage                TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new', 'contacted', 'qualified', 'proposal', 'won', 'lost')),
  expected_value       BIGINT NOT NULL DEFAULT 0 CHECK (expected_value >= 0),
  expected_close_date  DATE,
  owner_id             UUID REFERENCES users(id),
  lost_reason          TEXT,
  notes                TEXT,
  stage_changed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  converted_invoice_id UUID,
  converted_at         TIMESTAMPTZ,
  created_by           UUID REFERENCES users(id),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (contact_id IS NOT NULL OR prospect_name IS NOT NULL),
  CHECK (stage <> 'lost' OR lost_reason IS NOT NULL),
  FOREIGN KEY (tenant_id, contact_id)           REFERENCES contacts(tenant_id, id),
  FOREIGN KEY (tenant_id, source_id)            REFERENCES lead_sources(tenant_id, id),
  FOREIGN KEY (tenant_id, converted_invoice_id) REFERENCES sales_invoices(tenant_id, id)
);
CREATE INDEX leads_stage_idx ON leads (tenant_id, stage, created_at DESC);
CREATE INDEX leads_owner_idx ON leads (tenant_id, owner_id) WHERE owner_id IS NOT NULL;

ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE leads FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON leads FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON leads FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON leads TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON leads TO barakah_app;

-- 4. Activities: calls, meetings and tasks (CRM-005) --------------------------
CREATE TABLE crm_activities (
  id           UUID PRIMARY KEY,
  tenant_id    UUID NOT NULL REFERENCES tenants(id),
  kind         TEXT NOT NULL CHECK (kind IN ('call', 'meeting', 'task')),
  subject      TEXT NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 2 AND 200),
  due_at       TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  lead_id      UUID,
  contact_id   UUID,
  owner_id     UUID REFERENCES users(id),
  notes        TEXT,
  created_by   UUID REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, lead_id)    REFERENCES leads(tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts(tenant_id, id)
);
CREATE INDEX crm_activities_due_idx ON crm_activities (tenant_id, due_at) WHERE completed_at IS NULL;

ALTER TABLE crm_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_activities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm_activities FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON crm_activities FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON crm_activities TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON crm_activities TO barakah_app;
