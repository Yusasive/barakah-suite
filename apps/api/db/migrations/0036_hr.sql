-- Milestone 4 Slice 2: Human Resources (PRD HR-001 to HR-013, TRD 6.4 & 8.2).
-- Departments, designations, shifts, employees, leave types & requests, and attendance records.

-- 1. Departments ------------------------------------------------------------
CREATE TABLE departments (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  code        TEXT,
  name        TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  description TEXT,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX departments_name_live ON departments (tenant_id, lower(btrim(name))) WHERE is_active;

ALTER TABLE departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE departments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON departments FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON departments FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON departments TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON departments TO barakah_app;

-- 2. Designations -----------------------------------------------------------
CREATE TABLE designations (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  name        TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  description TEXT,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX designations_name_live ON designations (tenant_id, lower(btrim(name))) WHERE is_active;

ALTER TABLE designations ENABLE ROW LEVEL SECURITY;
ALTER TABLE designations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON designations FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON designations FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON designations TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON designations TO barakah_app;

-- 3. Shifts -----------------------------------------------------------------
CREATE TABLE shifts (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  name          TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
  start_time    TEXT NOT NULL CHECK (start_time ~ '^\d{2}:\d{2}$'),
  end_time      TEXT NOT NULL CHECK (end_time ~ '^\d{2}:\d{2}$'),
  grace_minutes SMALLINT NOT NULL DEFAULT 15 CHECK (grace_minutes BETWEEN 0 AND 180),
  -- ISO day of week: 1 = Monday .. 7 = Sunday
  working_days  SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5}',
  is_default    BOOLEAN NOT NULL DEFAULT false,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX shifts_name_live ON shifts (tenant_id, lower(btrim(name))) WHERE is_active;
CREATE UNIQUE INDEX shifts_one_default ON shifts (tenant_id) WHERE is_default AND is_active;

ALTER TABLE shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE shifts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON shifts FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON shifts FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON shifts TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON shifts TO barakah_app;

-- 4. Employees --------------------------------------------------------------
CREATE TABLE employees (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id),
  staff_no          TEXT NOT NULL CHECK (char_length(btrim(staff_no)) BETWEEN 1 AND 40),
  user_id           UUID REFERENCES users(id),
  full_name         TEXT NOT NULL CHECK (char_length(btrim(full_name)) BETWEEN 2 AND 160),
  gender            TEXT CHECK (gender IN ('male','female','other')),
  date_of_birth     DATE,
  phone             TEXT,
  email             TEXT,
  address           TEXT,
  next_of_kin_name  TEXT,
  next_of_kin_phone TEXT,
  department_id     UUID,
  designation_id    UUID,
  branch_id         UUID REFERENCES branches(id),
  manager_id        UUID,
  shift_id          UUID,
  employment_type   TEXT NOT NULL DEFAULT 'full_time'
                    CHECK (employment_type IN ('full_time','part_time','contract')),
  status            TEXT NOT NULL DEFAULT 'active'
                    CHECK (status IN ('active','on_leave','suspended','exited')),
  hire_date         DATE NOT NULL,
  exit_date         DATE,
  bank_name         TEXT,
  bank_account_name TEXT,
  bank_account_no   TEXT,
  created_by        UUID REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, department_id)  REFERENCES departments  (tenant_id, id),
  FOREIGN KEY (tenant_id, designation_id) REFERENCES designations (tenant_id, id),
  FOREIGN KEY (tenant_id, manager_id)     REFERENCES employees    (tenant_id, id),
  FOREIGN KEY (tenant_id, shift_id)       REFERENCES shifts       (tenant_id, id)
);
CREATE UNIQUE INDEX employees_staff_no_uniq ON employees (tenant_id, lower(btrim(staff_no)));
CREATE UNIQUE INDEX employees_user_uniq ON employees (tenant_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX employees_tenant_status_idx ON employees (tenant_id, status, lower(full_name));

ALTER TABLE employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE employees FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON employees FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON employees FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON employees TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON employees TO barakah_app;

-- 5. Leave types ------------------------------------------------------------
CREATE TABLE leave_types (
  id             UUID PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id),
  name           TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
  days_per_year  NUMERIC(5,2) NOT NULL CHECK (days_per_year >= 0 AND days_per_year <= 365),
  is_paid        BOOLEAN NOT NULL DEFAULT true,
  carry_over_max NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (carry_over_max >= 0),
  is_active      BOOLEAN NOT NULL DEFAULT true,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX leave_types_name_live ON leave_types (tenant_id, lower(btrim(name))) WHERE is_active;

ALTER TABLE leave_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE leave_types FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON leave_types FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON leave_types FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON leave_types TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON leave_types TO barakah_app;

-- 6. Leave requests ---------------------------------------------------------
CREATE TABLE leave_requests (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  employee_id   UUID NOT NULL,
  leave_type_id UUID NOT NULL,
  start_date    DATE NOT NULL,
  end_date      DATE NOT NULL,
  days          NUMERIC(5,2) NOT NULL CHECK (days > 0),
  reason        TEXT,
  status        TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('draft','pending','approved','rejected','cancelled')),
  workflow_id   UUID,
  decided_by    UUID REFERENCES users(id),
  decided_at    TIMESTAMPTZ,
  decision_note TEXT,
  created_by    UUID REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date),
  FOREIGN KEY (tenant_id, employee_id)   REFERENCES employees   (tenant_id, id),
  FOREIGN KEY (tenant_id, leave_type_id) REFERENCES leave_types (tenant_id, id)
);
CREATE INDEX leave_requests_emp_dates_idx ON leave_requests (tenant_id, employee_id, start_date DESC);
CREATE INDEX leave_requests_status_idx ON leave_requests (tenant_id, status, start_date DESC);

ALTER TABLE leave_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE leave_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON leave_requests FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON leave_requests FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON leave_requests TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON leave_requests TO barakah_app;

-- 7. Attendance records -----------------------------------------------------
CREATE TABLE attendance_records (
  id               UUID PRIMARY KEY,
  tenant_id        UUID NOT NULL REFERENCES tenants(id),
  employee_id      UUID NOT NULL,
  work_date        DATE NOT NULL,
  shift_id         UUID,
  clock_in         TIMESTAMPTZ,
  clock_out        TIMESTAMPTZ,
  status           TEXT NOT NULL CHECK (status IN ('present','late','absent','half_day','on_leave')),
  late_minutes     INTEGER NOT NULL DEFAULT 0 CHECK (late_minutes >= 0),
  overtime_minutes INTEGER NOT NULL DEFAULT 0 CHECK (overtime_minutes >= 0),
  worked_minutes   INTEGER NOT NULL DEFAULT 0 CHECK (worked_minutes >= 0),
  source           TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','web','csv')),
  note             TEXT,
  created_by       UUID REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, employee_id, work_date),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees (tenant_id, id),
  FOREIGN KEY (tenant_id, shift_id)    REFERENCES shifts    (tenant_id, id)
);
CREATE INDEX attendance_date_idx ON attendance_records (tenant_id, work_date DESC, employee_id);

ALTER TABLE attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_records FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON attendance_records FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON attendance_records FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON attendance_records TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON attendance_records TO barakah_app;
