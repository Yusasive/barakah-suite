-- HR for everyone: every member is an employee, HR officers add people, and two new HR areas: recruitment and performance.

-- 1. An employee waiting to start: hired from recruitment, details still being completed before the profile is activated.
ALTER TABLE employees DROP CONSTRAINT employees_status_check;
ALTER TABLE employees ADD CONSTRAINT employees_status_check
  CHECK (status IN ('onboarding','active','on_leave','suspended','exited'));

-- 2. Every member of a company is one of its employees. Existing employee records with the member's e-mail are linked first
--    (one per person); anyone still without a record gets one, numbered after the company's existing EMP- numbers.
WITH m AS (
  SELECT DISTINCT ON (tu.tenant_id, u.id) e.id AS emp_id, u.id AS user_id
    FROM tenant_users tu
    JOIN users u ON u.id = tu.user_id
    JOIN employees e ON e.tenant_id = tu.tenant_id AND e.user_id IS NULL
                    AND e.email IS NOT NULL AND lower(btrim(e.email)) = lower(u.email)
   WHERE tu.status = 'active'
     AND NOT EXISTS (SELECT 1 FROM employees x WHERE x.tenant_id = tu.tenant_id AND x.user_id = u.id)
   ORDER BY tu.tenant_id, u.id, e.created_at
)
UPDATE employees e SET user_id = m.user_id, updated_at = now() FROM m WHERE e.id = m.emp_id;

WITH base AS (
  SELECT tenant_id, COALESCE(MAX((substring(staff_no FROM '(?i)^emp-(\d+)$'))::bigint), 0) AS n
    FROM employees GROUP BY tenant_id
), todo AS (
  SELECT tu.tenant_id, tu.user_id, u.name, u.email, tu.created_at::date AS hired, tu.branch_ids,
         row_number() OVER (PARTITION BY tu.tenant_id ORDER BY tu.created_at, tu.id) AS k
    FROM tenant_users tu JOIN users u ON u.id = tu.user_id
   WHERE tu.status = 'active'
     AND NOT EXISTS (SELECT 1 FROM employees e WHERE e.tenant_id = tu.tenant_id AND e.user_id = tu.user_id)
)
INSERT INTO employees (id, tenant_id, staff_no, user_id, full_name, email, branch_id, employment_type, status, hire_date)
SELECT gen_random_uuid(), t.tenant_id,
       'EMP-' || lpad((COALESCE(b.n, 0) + t.k)::text, 4, '0'),
       t.user_id,
       CASE WHEN char_length(btrim(t.name)) >= 2 THEN left(btrim(t.name), 160) ELSE split_part(t.email, '@', 1) END,
       t.email,
       CASE WHEN array_length(t.branch_ids, 1) = 1 THEN t.branch_ids[1] END,
       'full_time', 'active', t.hired
  FROM todo t LEFT JOIN base b ON b.tenant_id = t.tenant_id;

-- 3. The new permissions for companies that already exist (new companies get them from the catalogue). Only adds.
INSERT INTO role_permissions (tenant_id, role_id, permission)
SELECT r.tenant_id, r.id, g.permission
  FROM roles r
  JOIN (VALUES
  ('admin','hr:appraisal:approve'),
  ('admin','hr:appraisal:create'),
  ('admin','hr:appraisal:edit'),
  ('admin','hr:appraisal:export'),
  ('admin','hr:appraisal:read'),
  ('admin','hr:recruitment:approve'),
  ('admin','hr:recruitment:create'),
  ('admin','hr:recruitment:edit'),
  ('admin','hr:recruitment:export'),
  ('admin','hr:recruitment:read'),
  ('admin','hr:self:create'),
  ('admin','hr:self:read'),
  ('accountant','hr:self:create'),
  ('accountant','hr:self:read'),
  ('hr_officer','hr:appraisal:approve'),
  ('hr_officer','hr:appraisal:create'),
  ('hr_officer','hr:appraisal:delete'),
  ('hr_officer','hr:appraisal:edit'),
  ('hr_officer','hr:appraisal:export'),
  ('hr_officer','hr:appraisal:read'),
  ('hr_officer','hr:recruitment:approve'),
  ('hr_officer','hr:recruitment:create'),
  ('hr_officer','hr:recruitment:delete'),
  ('hr_officer','hr:recruitment:edit'),
  ('hr_officer','hr:recruitment:export'),
  ('hr_officer','hr:recruitment:read'),
  ('hr_officer','hr:self:create'),
  ('hr_officer','hr:self:read'),
  ('hr_officer','org:user:create'),
  ('hr_officer','org:user:edit'),
  ('hr_officer','org:user:read'),
  ('payroll_officer','hr:self:create'),
  ('payroll_officer','hr:self:read'),
  ('store_officer','hr:self:create'),
  ('store_officer','hr:self:read'),
  ('sales','hr:self:create'),
  ('sales','hr:self:read'),
  ('project_manager','hr:self:create'),
  ('project_manager','hr:self:read'),
  ('foundation_admin','hr:self:create'),
  ('foundation_admin','hr:self:read'),
  ('read_only','hr:self:create'),
  ('read_only','hr:self:read')

  ) AS g(role_key, permission) ON g.role_key = r.key
ON CONFLICT DO NOTHING;

-- 3b. Staff: the default role for an ordinary employee (their own HR, requisitions and expense claims). It is the role HR
--     gives the people it adds; an Owner or Admin can give someone more later. Added to every existing company.
INSERT INTO roles (id, tenant_id, key, name, is_system)
SELECT gen_random_uuid(), t.id, 'staff', 'Staff', true
  FROM tenants t
 WHERE NOT EXISTS (SELECT 1 FROM roles r WHERE r.tenant_id = t.id AND r.key = 'staff');

INSERT INTO role_permissions (tenant_id, role_id, permission)
SELECT r.tenant_id, r.id, g.permission
  FROM roles r
  JOIN (VALUES
  ('accounting:expense:create'),
  ('accounting:expense:edit'),
  ('accounting:expense:read'),
  ('accounting:requisition:create'),
  ('accounting:requisition:edit'),
  ('accounting:requisition:read'),
  ('dashboard:overview:read'),
  ('hr:self:create'),
  ('hr:self:read')
  ) AS g(permission) ON r.key = 'staff'
ON CONFLICT DO NOTHING;

-- 4. Recruitment ---------------------------------------------------------------------------------------------------------
CREATE TABLE job_openings (
  id               UUID PRIMARY KEY,
  tenant_id        UUID NOT NULL REFERENCES tenants(id),
  title            TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 160),
  department_id    UUID,
  description      TEXT NOT NULL,
  requirements     TEXT,
  employment_type  TEXT NOT NULL CHECK (employment_type IN ('full_time','part_time','contract','internship','temporary')),
  location         TEXT,
  deadline         DATE,
  positions        INTEGER NOT NULL DEFAULT 1 CHECK (positions BETWEEN 1 AND 500),
  salary_min       BIGINT CHECK (salary_min >= 0),
  salary_max       BIGINT CHECK (salary_max >= 0),
  show_salary      BOOLEAN NOT NULL DEFAULT false,
  questions        JSONB NOT NULL DEFAULT '[]',
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed')),
  -- "<tenant id>.<random>": the tenant part lets the public page set the company context, the random part is the key.
  public_token     TEXT NOT NULL UNIQUE,
  published_at     TIMESTAMPTZ,
  closed_at        TIMESTAMPTZ,
  created_by       UUID REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (salary_max IS NULL OR salary_min IS NULL OR salary_max >= salary_min),
  FOREIGN KEY (tenant_id, department_id) REFERENCES departments (tenant_id, id)
);
CREATE INDEX job_openings_status_idx ON job_openings (tenant_id, status, created_at DESC);

CREATE TABLE job_applications (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id),
  job_id            UUID NOT NULL,
  full_name         TEXT NOT NULL,
  email             TEXT NOT NULL,
  phone             TEXT NOT NULL,
  address           TEXT NOT NULL,
  education         TEXT NOT NULL,
  experience        TEXT NOT NULL,
  cover_letter      TEXT,
  answers           JSONB NOT NULL DEFAULT '{}',
  status            TEXT NOT NULL DEFAULT 'received' CHECK (status IN (
                      'received','under_review','shortlisted','interview_scheduled','interview_completed',
                      'offer_extended','hired','rejected','withdrawn')),
  rating            SMALLINT CHECK (rating BETWEEN 1 AND 5),
  notes             TEXT,
  -- the applicant's files arrive one at a time after the form; the application counts once it is submitted
  upload_token_hash TEXT,
  upload_expires_at TIMESTAMPTZ,
  submitted_at      TIMESTAMPTZ,
  employee_id       UUID,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job_openings (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees (tenant_id, id)
);
-- one application per person per vacancy
CREATE UNIQUE INDEX job_applications_once_idx ON job_applications (tenant_id, job_id, lower(email))
  WHERE submitted_at IS NOT NULL;
CREATE INDEX job_applications_job_idx ON job_applications (tenant_id, job_id, status, submitted_at DESC);

CREATE TABLE application_events (
  id             UUID PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id),
  application_id UUID NOT NULL,
  from_status    TEXT,
  to_status      TEXT,
  note           TEXT,
  actor_id       UUID REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, application_id) REFERENCES job_applications (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX application_events_app_idx ON application_events (tenant_id, application_id, created_at);

CREATE TABLE interviews (
  id               UUID PRIMARY KEY,
  tenant_id        UUID NOT NULL REFERENCES tenants(id),
  application_id   UUID NOT NULL,
  scheduled_at     TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 10 AND 600),
  mode             TEXT NOT NULL CHECK (mode IN ('in_person','phone','video')),
  location         TEXT,
  status           TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','cancelled')),
  notes            TEXT,
  created_by       UUID REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, application_id) REFERENCES job_applications (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX interviews_when_idx ON interviews (tenant_id, scheduled_at);

CREATE TABLE interview_panel (
  tenant_id      UUID NOT NULL REFERENCES tenants(id),
  interview_id   UUID NOT NULL,
  user_id        UUID NOT NULL REFERENCES users(id),
  rating         SMALLINT CHECK (rating BETWEEN 1 AND 5),
  recommendation TEXT CHECK (recommendation IN ('hire','maybe','no_hire')),
  feedback       TEXT,
  submitted_at   TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, interview_id, user_id),
  FOREIGN KEY (tenant_id, interview_id) REFERENCES interviews (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX interview_panel_user_idx ON interview_panel (tenant_id, user_id);

-- 5. Performance ---------------------------------------------------------------------------------------------------------
ALTER TABLE tenant_settings ADD COLUMN appraisal_bands JSONB;

CREATE TABLE appraisal_templates (
  id             UUID PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id),
  name           TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  description    TEXT,
  department_id  UUID,
  designation_id UUID,
  kpi_weight     SMALLINT NOT NULL DEFAULT 50 CHECK (kpi_weight BETWEEN 0 AND 100),
  criteria       JSONB NOT NULL DEFAULT '[]',
  is_active      BOOLEAN NOT NULL DEFAULT true,
  created_by     UUID REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, department_id)  REFERENCES departments  (tenant_id, id),
  FOREIGN KEY (tenant_id, designation_id) REFERENCES designations (tenant_id, id)
);

CREATE TABLE appraisal_cycles (
  id                      UUID PRIMARY KEY,
  tenant_id               UUID NOT NULL REFERENCES tenants(id),
  name                    TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  frequency               TEXT NOT NULL CHECK (frequency IN ('monthly','quarterly','biannual','annual')),
  start_date              DATE NOT NULL,
  end_date                DATE NOT NULL,
  submission_deadline     DATE NOT NULL,
  template_id             UUID NOT NULL,
  department_ids          UUID[],
  employee_ids            UUID[],
  hr_review               BOOLEAN NOT NULL DEFAULT true,
  final_approver_id       UUID REFERENCES users(id),
  require_acknowledgement BOOLEAN NOT NULL DEFAULT true,
  status                  TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','closed')),
  activated_at            TIMESTAMPTZ,
  created_by              UUID REFERENCES users(id),
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (end_date >= start_date),
  FOREIGN KEY (tenant_id, template_id) REFERENCES appraisal_templates (tenant_id, id)
);

CREATE TABLE appraisals (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id),
  cycle_id          UUID NOT NULL,
  employee_id       UUID NOT NULL,
  reviewer_user_id  UUID REFERENCES users(id),
  -- the template as it stood when the cycle started: later edits to the template never change an appraisal under way
  criteria          JSONB NOT NULL DEFAULT '[]',
  kpi_weight        SMALLINT NOT NULL,
  stage             TEXT NOT NULL DEFAULT 'self_review' CHECK (stage IN (
                      'self_review','manager_review','hr_review','final_approval','acknowledgement','completed')),
  returned          BOOLEAN NOT NULL DEFAULT false,
  self_ratings      JSONB NOT NULL DEFAULT '{}',
  self_summary      JSONB NOT NULL DEFAULT '{}',
  manager_ratings   JSONB NOT NULL DEFAULT '{}',
  manager_comments  TEXT,
  manager_recommendation TEXT,
  hr_comments       TEXT,
  final_comments    TEXT,
  score             NUMERIC(5,2),
  rating_label      TEXT,
  self_submitted_at TIMESTAMPTZ,
  manager_submitted_at TIMESTAMPTZ,
  completed_at      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, cycle_id, employee_id),
  FOREIGN KEY (tenant_id, cycle_id)    REFERENCES appraisal_cycles (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees (tenant_id, id)
);
CREATE INDEX appraisals_employee_idx ON appraisals (tenant_id, employee_id, created_at DESC);
CREATE INDEX appraisals_reviewer_idx ON appraisals (tenant_id, reviewer_user_id) WHERE reviewer_user_id IS NOT NULL;

CREATE TABLE appraisal_events (
  id           UUID PRIMARY KEY,
  tenant_id    UUID NOT NULL REFERENCES tenants(id),
  appraisal_id UUID NOT NULL,
  action       TEXT NOT NULL,
  from_stage   TEXT,
  to_stage     TEXT,
  comment      TEXT,
  actor_id     UUID REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, appraisal_id) REFERENCES appraisals (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX appraisal_events_idx ON appraisal_events (tenant_id, appraisal_id, created_at);

CREATE TABLE appraisal_kpis (
  id                 UUID PRIMARY KEY,
  tenant_id          UUID NOT NULL REFERENCES tenants(id),
  employee_id        UUID NOT NULL,
  cycle_id           UUID,
  department_id      UUID,
  name               TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 160),
  description        TEXT,
  kind               TEXT NOT NULL CHECK (kind IN ('numeric','milestone','rating')),
  target             NUMERIC(20,2) NOT NULL CHECK (target > 0),
  actual             NUMERIC(20,2),
  verified_actual    NUMERIC(20,2),
  unit               TEXT,
  higher_is_better   BOOLEAN NOT NULL DEFAULT true,
  weight             NUMERIC(5,2) NOT NULL CHECK (weight BETWEEN 0 AND 100),
  start_date         DATE,
  deadline           DATE,
  employee_comment   TEXT,
  supervisor_comment TEXT,
  created_by         UUID REFERENCES users(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id)   REFERENCES employees (tenant_id, id),
  FOREIGN KEY (tenant_id, cycle_id)      REFERENCES appraisal_cycles (tenant_id, id),
  FOREIGN KEY (tenant_id, department_id) REFERENCES departments (tenant_id, id)
);
CREATE INDEX appraisal_kpis_employee_idx ON appraisal_kpis (tenant_id, employee_id, cycle_id);

CREATE TABLE improvement_plans (
  id                 UUID PRIMARY KEY,
  tenant_id          UUID NOT NULL REFERENCES tenants(id),
  employee_id        UUID NOT NULL,
  appraisal_id       UUID,
  kind               TEXT NOT NULL CHECK (kind IN ('pip','development')),
  gaps               TEXT NOT NULL,
  improvements       TEXT NOT NULL,
  training           TEXT,
  outcomes           TEXT NOT NULL,
  supervisor_user_id UUID REFERENCES users(id),
  deadline           DATE NOT NULL,
  review_dates       DATE[] NOT NULL DEFAULT '{}',
  status             TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','completed','cancelled')),
  progress_note      TEXT,
  created_by         UUID REFERENCES users(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id)  REFERENCES employees (tenant_id, id),
  FOREIGN KEY (tenant_id, appraisal_id) REFERENCES appraisals (tenant_id, id)
);
CREATE INDEX improvement_plans_employee_idx ON improvement_plans (tenant_id, employee_id, created_at DESC);

CREATE TABLE appraisal_recommendations (
  id           UUID PRIMARY KEY,
  tenant_id    UUID NOT NULL REFERENCES tenants(id),
  appraisal_id UUID NOT NULL,
  employee_id  UUID NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('promotion','salary_review','bonus','recognition','training',
                                             'confirmation','pip','reassignment')),
  details      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','rejected')),
  proposed_by  UUID REFERENCES users(id),
  decided_by   UUID REFERENCES users(id),
  decided_at   TIMESTAMPTZ,
  decision_note TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, appraisal_id) REFERENCES appraisals (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id)  REFERENCES employees (tenant_id, id)
);
CREATE INDEX appraisal_recommendations_idx ON appraisal_recommendations (tenant_id, status, created_at DESC);

-- 6. Every new table: the company's own rows only, for the app; read-only for the platform console.
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['job_openings','job_applications','application_events','interviews','interview_panel',
                           'appraisal_templates','appraisal_cycles','appraisals','appraisal_events','appraisal_kpis',
                           'improvement_plans','appraisal_recommendations']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I FOR ALL TO barakah_app
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    EXECUTE format('CREATE POLICY platform_read ON %I FOR SELECT TO barakah_platform USING (true)', t);
    EXECUTE format('GRANT SELECT ON %I TO barakah_platform', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO barakah_app', t);
  END LOOP;
END $$;
