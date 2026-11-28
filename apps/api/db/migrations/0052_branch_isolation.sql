-- Strict multi-branch isolation (multi-tenant-like separation per branch on Enterprise plans).
-- When app.branch_ids is empty/unset ("All branches"), every branch in the tenant is visible.
-- When app.branch_ids is set (Owner switched to a branch, or staff restricted to branch(es)),
-- RESTRICTIVE RLS isolates reads and writes to the active branch(es), and BEFORE INSERT triggers
-- automatically stamp branch_id on newly created records.

-- 1. Helper functions for branch isolation
CREATE OR REPLACE FUNCTION active_branch_ids() RETURNS uuid[]
LANGUAGE plpgsql STABLE AS $$
DECLARE
  raw text := NULLIF(current_setting('app.branch_ids', true), '');
BEGIN
  IF raw IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN string_to_array(raw, ',')::uuid[];
END;
$$;

CREATE OR REPLACE FUNCTION branch_visible(row_branch_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE AS $$
DECLARE
  ids uuid[] := active_branch_ids();
BEGIN
  IF ids IS NULL THEN
    RETURN true;
  END IF;
  IF row_branch_id IS NOT NULL THEN
    RETURN row_branch_id = ANY(ids);
  END IF;
  -- Legacy untagged rows (e.g. immutable journal_entries created before multi-branch) belong to Head Office (is_default).
  RETURN EXISTS (
    SELECT 1 FROM branches b
     WHERE b.id = ANY(ids)
       AND b.is_default = true
  );
END;
$$;

CREATE OR REPLACE FUNCTION stamp_branch_id() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  ids uuid[] := active_branch_ids();
BEGIN
  IF NEW.branch_id IS NULL AND ids IS NOT NULL AND array_length(ids, 1) >= 1 THEN
    NEW.branch_id := ids[1];
  END IF;
  RETURN NEW;
END;
$$;

-- 2. Add branch_id to operational tables that did not yet carry it
ALTER TABLE contacts              ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES branches(id) ON DELETE SET NULL;
ALTER TABLE items                 ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES branches(id) ON DELETE SET NULL;
ALTER TABLE credit_notes          ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES branches(id) ON DELETE SET NULL;
ALTER TABLE supplier_credit_notes ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES branches(id) ON DELETE SET NULL;
ALTER TABLE bank_accounts         ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES branches(id) ON DELETE SET NULL;
ALTER TABLE leads                 ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES branches(id) ON DELETE SET NULL;
ALTER TABLE crm_prospects         ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES branches(id) ON DELETE SET NULL;
ALTER TABLE crm_activities        ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES branches(id) ON DELETE SET NULL;
ALTER TABLE hr_announcements      ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES branches(id) ON DELETE SET NULL;
ALTER TABLE stock_entries         ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES branches(id) ON DELETE SET NULL;
ALTER TABLE leave_requests        ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES branches(id) ON DELETE SET NULL;
ALTER TABLE attendance_records    ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES branches(id) ON DELETE SET NULL;

-- 3. Backfill existing records so Head Office (is_default) owns pre-existing data, leaving new branches completely clean
UPDATE stock_entries se
   SET branch_id = COALESCE(w.branch_id, (SELECT b.id FROM branches b WHERE b.tenant_id = se.tenant_id AND b.is_default LIMIT 1))
  FROM warehouses w
 WHERE se.branch_id IS NULL AND w.id = COALESCE(se.warehouse_id, se.to_warehouse_id);

UPDATE leave_requests lr
   SET branch_id = COALESCE(e.branch_id, (SELECT b.id FROM branches b WHERE b.tenant_id = lr.tenant_id AND b.is_default LIMIT 1))
  FROM employees e
 WHERE lr.branch_id IS NULL AND e.id = lr.employee_id;

UPDATE attendance_records ar
   SET branch_id = COALESCE(e.branch_id, (SELECT b.id FROM branches b WHERE b.tenant_id = ar.tenant_id AND b.is_default LIMIT 1))
  FROM employees e
 WHERE ar.branch_id IS NULL AND e.id = ar.employee_id;

DO $$
DECLARE
  tbl text;
  backfill_tables text[] := ARRAY[
    'contacts', 'items', 'credit_notes', 'supplier_credit_notes', 'bank_accounts',
    'leads', 'crm_prospects', 'crm_activities', 'hr_announcements',
    'sales_invoices', 'receipts', 'waybills', 'bills', 'supplier_payments',
    'expense_claims', 'requisitions', 'warehouses', 'stock_entries',
    'employees', 'leave_requests', 'attendance_records', 'payroll_runs',
    'fixed_assets', 'projects', 'workflow_instances'
  ];
BEGIN
  FOREACH tbl IN ARRAY backfill_tables LOOP
    EXECUTE format(
      'UPDATE %I t SET branch_id = (SELECT b.id FROM branches b WHERE b.tenant_id = t.tenant_id AND b.is_default LIMIT 1) WHERE t.branch_id IS NULL',
      tbl
    );
  END LOOP;
END $$;

-- 4. Attach BEFORE INSERT auto-stamping trigger and RESTRICTIVE branch_isolation RLS policy
DO $$
DECLARE
  tbl text;
  isolated_tables text[] := ARRAY[
    'sales_invoices', 'receipts', 'credit_notes', 'waybills',
    'bills', 'supplier_payments', 'supplier_credit_notes',
    'expense_claims', 'requisitions', 'journal_entries',
    'bank_accounts', 'contacts', 'items',
    'leads', 'crm_prospects', 'crm_activities',
    'warehouses', 'stock_entries',
    'leave_requests', 'attendance_records', 'hr_announcements',
    'payroll_runs', 'fixed_assets', 'projects', 'workflow_instances'
  ];
BEGIN
  FOREACH tbl IN ARRAY isolated_tables LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_stamp_branch_id ON %I', tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_stamp_branch_id BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION stamp_branch_id()',
      tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS branch_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY branch_isolation ON %I AS RESTRICTIVE FOR ALL TO barakah_app USING (branch_visible(branch_id)) WITH CHECK (branch_visible(branch_id))',
      tbl
    );
  END LOOP;
END $$;

-- Employees: branch-isolated, while still allowing a user to read their own employee profile under My HR
DROP TRIGGER IF EXISTS trg_stamp_branch_id ON employees;
CREATE TRIGGER trg_stamp_branch_id
  BEFORE INSERT ON employees
  FOR EACH ROW EXECUTE FUNCTION stamp_branch_id();

DROP POLICY IF EXISTS branch_isolation ON employees;
CREATE POLICY branch_isolation ON employees
  AS RESTRICTIVE FOR ALL TO barakah_app
  USING (
    branch_visible(branch_id)
    OR user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
  )
  WITH CHECK (branch_visible(branch_id));

-- 5. Indexes for fast branch-scoped lookups
CREATE INDEX IF NOT EXISTS contacts_branch_idx       ON contacts (tenant_id, branch_id);
CREATE INDEX IF NOT EXISTS items_branch_idx          ON items (tenant_id, branch_id);
CREATE INDEX IF NOT EXISTS leads_branch_idx          ON leads (tenant_id, branch_id);
CREATE INDEX IF NOT EXISTS crm_prospects_branch_idx  ON crm_prospects (tenant_id, branch_id);
CREATE INDEX IF NOT EXISTS crm_activities_branch_idx ON crm_activities (tenant_id, branch_id);
CREATE INDEX IF NOT EXISTS stock_entries_branch_idx  ON stock_entries (tenant_id, branch_id);
CREATE INDEX IF NOT EXISTS leave_requests_branch_idx ON leave_requests (tenant_id, branch_id);
CREATE INDEX IF NOT EXISTS attendance_branch_idx     ON attendance_records (tenant_id, branch_id);
