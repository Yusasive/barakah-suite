-- 0096_staff_performance_analytics.sql
-- Admin Console Staff Performance Analytics (Sales, Implementation, Customer Service)
-- Supports department classification, salesperson customer/payment traceability,
-- configurable sales commission rates, KPI targets, implementation tracking,
-- support response/resolution/CSAT tracking, and automated commission accruals.

ALTER TABLE platform_users
  ADD COLUMN IF NOT EXISTS department     TEXT    NOT NULL DEFAULT 'operations'
    CHECK (department IN ('sales', 'implementation', 'customer_service', 'finance', 'compliance', 'operations', 'executive')),
  ADD COLUMN IF NOT EXISTS sales_code     TEXT,
  ADD COLUMN IF NOT EXISTS commission_bps INTEGER NOT NULL DEFAULT 500
    CHECK (commission_bps BETWEEN 0 AND 5000);

CREATE UNIQUE INDEX IF NOT EXISTS platform_users_sales_code_uidx
  ON platform_users (UPPER(sales_code))
  WHERE sales_code IS NOT NULL;

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS sales_staff_id UUID REFERENCES platform_users(id);

CREATE INDEX IF NOT EXISTS tenants_sales_staff_idx
  ON tenants (sales_staff_id)
  WHERE sales_staff_id IS NOT NULL;

ALTER TABLE support_tickets
  ADD COLUMN IF NOT EXISTS first_responded_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS satisfaction_rating SMALLINT CHECK (satisfaction_rating BETWEEN 1 AND 5);

CREATE TABLE IF NOT EXISTS staff_kpi_targets (
  id                 UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id           UUID          NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  period_year        INTEGER       NOT NULL CHECK (period_year BETWEEN 2020 AND 2100),
  period_month       INTEGER       NOT NULL CHECK (period_month BETWEEN 1 AND 12),
  department         TEXT          NOT NULL,
  sales_target_kobo  BIGINT        NOT NULL DEFAULT 0 CHECK (sales_target_kobo >= 0),
  customers_target   INTEGER       NOT NULL DEFAULT 0 CHECK (customers_target >= 0),
  onboarding_target  INTEGER       NOT NULL DEFAULT 0 CHECK (onboarding_target >= 0),
  tickets_target     INTEGER       NOT NULL DEFAULT 0 CHECK (tickets_target >= 0),
  sla_hours_target   NUMERIC(6, 2) NOT NULL DEFAULT 24 CHECK (sla_hours_target > 0),
  notes              TEXT,
  updated_by         UUID          REFERENCES platform_users(id),
  created_at         TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ   NOT NULL DEFAULT now(),
  UNIQUE (staff_id, period_year, period_month)
);

CREATE TABLE IF NOT EXISTS staff_sales_commissions (
  id                     UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id               UUID        NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  tenant_id              UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  payment_id             UUID,
  gross_amount_kobo      BIGINT      NOT NULL CHECK (gross_amount_kobo >= 0),
  commission_bps         INTEGER     NOT NULL CHECK (commission_bps BETWEEN 0 AND 5000),
  commission_amount_kobo BIGINT      NOT NULL CHECK (commission_amount_kobo >= 0),
  status                 TEXT        NOT NULL DEFAULT 'earned'
    CHECK (status IN ('earned', 'paid', 'reversed')),
  paid_at                TIMESTAMPTZ,
  paid_reference         TEXT,
  notes                  TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS staff_sales_comm_payment_uidx
  ON staff_sales_commissions (staff_id, payment_id)
  WHERE payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS staff_sales_comm_staff_idx
  ON staff_sales_commissions (staff_id, created_at DESC);

CREATE TABLE IF NOT EXISTS staff_implementations (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  staff_id           UUID        NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  status             TEXT        NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'in_progress', 'completed', 'on_hold')),
  sessions_conducted INTEGER     NOT NULL DEFAULT 0 CHECK (sessions_conducted >= 0),
  assigned_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at         TIMESTAMPTZ,
  completed_at       TIMESTAMPTZ,
  notes              TEXT,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, staff_id)
);

CREATE INDEX IF NOT EXISTS staff_impl_staff_idx
  ON staff_implementations (staff_id, status, assigned_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON staff_kpi_targets TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON staff_sales_commissions TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON staff_implementations TO barakah_platform;
GRANT UPDATE (sales_staff_id) ON tenants TO barakah_platform;
