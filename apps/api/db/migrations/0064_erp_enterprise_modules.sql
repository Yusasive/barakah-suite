-- Comprehensive PRD Wave 3: Documents Repository (6.9), Departmental Budgeting (6.10) & QHSE (6.11).

-- 1. Documents Repository ---------------------------------------------------------------------
CREATE TABLE document_folders (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       TEXT        NOT NULL,
  parent_id  UUID,
  created_by UUID        REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, parent_id) REFERENCES document_folders (tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE document_folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_folders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON document_folders FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON document_folders FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, UPDATE ON document_folders TO barakah_app;
GRANT SELECT ON document_folders TO barakah_platform;

CREATE TABLE tenant_documents (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  folder_id           UUID,
  title               TEXT        NOT NULL,
  file_name           TEXT        NOT NULL,
  mime_type           TEXT        NOT NULL,
  size_bytes          INTEGER     NOT NULL CHECK (size_bytes >= 0 AND size_bytes <= 5242880),
  category            TEXT        NOT NULL DEFAULT 'general',
  tags                TEXT[]      NOT NULL DEFAULT '{}',
  related_entity_type TEXT,
  related_entity_id   UUID,
  version             INTEGER     NOT NULL DEFAULT 1,
  storage_ref         TEXT        NOT NULL,
  content_base64      TEXT        NOT NULL,
  uploaded_by         UUID        REFERENCES users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, folder_id) REFERENCES document_folders (tenant_id, id) ON DELETE SET NULL
);
CREATE INDEX tenant_documents_tenant_idx ON tenant_documents (tenant_id, category, created_at DESC);

ALTER TABLE tenant_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_documents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_documents FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON tenant_documents FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, UPDATE ON tenant_documents TO barakah_app;
GRANT SELECT ON tenant_documents TO barakah_platform;

-- 2. Departmental Budgeting -------------------------------------------------------------------
CREATE TABLE budget_periods (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       TEXT        NOT NULL,
  start_date DATE        NOT NULL,
  end_date   DATE        NOT NULL,
  status     TEXT        NOT NULL DEFAULT 'open' CHECK (status IN ('draft', 'open', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name)
);

ALTER TABLE budget_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE budget_periods FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON budget_periods FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON budget_periods FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, UPDATE ON budget_periods TO barakah_app;
GRANT SELECT ON budget_periods TO barakah_platform;

CREATE TABLE department_budgets (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period_id          UUID        NOT NULL,
  department_id      UUID        NOT NULL,
  account_id         UUID        NOT NULL,
  category_label     TEXT        NOT NULL,
  budget_amount_kobo BIGINT      NOT NULL CHECK (budget_amount_kobo >= 0),
  revision_no        INTEGER     NOT NULL DEFAULT 1,
  status             TEXT        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved')),
  notes              TEXT,
  approved_by        UUID        REFERENCES users(id),
  approved_at        TIMESTAMPTZ,
  created_by         UUID        REFERENCES users(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, period_id) REFERENCES budget_periods (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, department_id) REFERENCES departments (tenant_id, id),
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts (tenant_id, id)
);

ALTER TABLE department_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE department_budgets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON department_budgets FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON department_budgets FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, UPDATE ON department_budgets TO barakah_app;
GRANT SELECT ON department_budgets TO barakah_platform;

CREATE TABLE budget_revisions (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  budget_id            UUID        NOT NULL,
  revision_no          INTEGER     NOT NULL,
  previous_amount_kobo BIGINT      NOT NULL,
  new_amount_kobo      BIGINT      NOT NULL,
  reason               TEXT        NOT NULL,
  changed_by           UUID        REFERENCES users(id),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, budget_id) REFERENCES department_budgets (tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE budget_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE budget_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON budget_revisions FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON budget_revisions FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT ON budget_revisions TO barakah_app;
GRANT SELECT ON budget_revisions TO barakah_platform;

-- 3. QHSE (Incidents & Audits) ----------------------------------------------------------------
CREATE TABLE qhse_incidents (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  incident_no       TEXT        NOT NULL,
  title             TEXT        NOT NULL,
  incident_type     TEXT        NOT NULL CHECK (incident_type IN (
                      'safety', 'health', 'environment', 'quality', 'security', 'near_miss'
                    )),
  severity          TEXT        NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  occurred_at       DATE        NOT NULL,
  location          TEXT        NOT NULL,
  description       TEXT        NOT NULL,
  people_involved   TEXT,
  is_restricted     BOOLEAN     NOT NULL DEFAULT false,
  root_cause        TEXT,
  corrective_action TEXT,
  action_owner      TEXT,
  due_date          DATE,
  status            TEXT        NOT NULL DEFAULT 'reported' CHECK (status IN (
                      'reported', 'investigating', 'capa_assigned', 'closed'
                    )),
  reported_by       UUID        REFERENCES users(id),
  closed_at         TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, incident_no)
);

ALTER TABLE qhse_incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE qhse_incidents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON qhse_incidents FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON qhse_incidents FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, UPDATE ON qhse_incidents TO barakah_app;
GRANT SELECT ON qhse_incidents TO barakah_platform;

CREATE TABLE qhse_audits (
  id                      UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  audit_no                TEXT        NOT NULL,
  title                   TEXT        NOT NULL,
  scope                   TEXT        NOT NULL,
  criteria                TEXT        NOT NULL,
  auditor_name            TEXT        NOT NULL,
  audit_date              DATE        NOT NULL,
  findings                TEXT,
  non_conformities_count  INTEGER     NOT NULL DEFAULT 0 CHECK (non_conformities_count >= 0),
  corrective_plan         TEXT,
  due_date                DATE,
  status                  TEXT        NOT NULL DEFAULT 'planned' CHECK (status IN (
                            'planned', 'in_progress', 'completed', 'closed'
                          )),
  created_by              UUID        REFERENCES users(id),
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, audit_no)
);

ALTER TABLE qhse_audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE qhse_audits FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON qhse_audits FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON qhse_audits FOR SELECT TO barakah_platform USING (true);
GRANT SELECT, INSERT, UPDATE ON qhse_audits TO barakah_app;
GRANT SELECT ON qhse_audits TO barakah_platform;
