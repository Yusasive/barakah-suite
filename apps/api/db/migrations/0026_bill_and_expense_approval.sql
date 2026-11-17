-- Purchase invoices (bills) can go through approval, like sales invoices: a bill drafted while the company has approval on
-- carries its workflow instance, and is posted by its approval.
ALTER TABLE bills ADD COLUMN workflow_id UUID;
CREATE INDEX bills_workflow_idx ON bills (tenant_id, workflow_id) WHERE workflow_id IS NOT NULL;

-- Expense claims: always approved by someone other than the claimant before they reach the books. A claim the company paid is
-- posted when approved; one the employee paid out of pocket is approved, then reimbursed, and posted when reimbursed.
CREATE TABLE expense_claims (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  number        TEXT,
  claimant_id   UUID NOT NULL REFERENCES users(id),
  category_id   UUID NOT NULL,
  amount        BIGINT NOT NULL CHECK (amount > 0),
  expense_date  DATE NOT NULL,
  description   TEXT NOT NULL CHECK (char_length(btrim(description)) BETWEEN 3 AND 500),
  merchant      TEXT,
  paid_by       TEXT NOT NULL CHECK (paid_by IN ('company','employee')),
  method        TEXT NOT NULL CHECK (method IN ('cash','bank_transfer','cheque','card','pos','mobile_money')),
  bank_account_id UUID,
  branch_id     UUID,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','posted')),
  workflow_id   UUID NOT NULL,
  entry_id      UUID,
  posted_at     TIMESTAMPTZ,
  posted_by     UUID REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((status = 'draft') = (number IS NULL)),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, category_id) REFERENCES accounts (tenant_id, id)
);
CREATE UNIQUE INDEX expense_claims_number_idx ON expense_claims (tenant_id, number) WHERE number IS NOT NULL;
CREATE INDEX expense_claims_claimant_idx ON expense_claims (tenant_id, claimant_id, created_at DESC);
ALTER TABLE expense_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE expense_claims FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON expense_claims FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_read ON expense_claims FOR SELECT TO barakah_platform USING (true);
GRANT SELECT ON expense_claims TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON expense_claims TO barakah_app;
