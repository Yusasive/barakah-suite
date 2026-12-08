-- 0094_funding_financial_consent.sql
-- Customer-controlled consent for Admin Console visibility of full company financial records
-- granted when accepting Funding Terms & Conditions (and revocable by the customer at any time).

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS funding_financial_consent  BOOLEAN     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS funding_consent_version    TEXT,
  ADD COLUMN IF NOT EXISTS funding_consent_granted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS funding_consent_granted_by UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS funding_consent_revoked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS funding_consent_revoked_by UUID REFERENCES users(id);

-- Allow tenant app role to update its own consent columns
GRANT UPDATE (
  funding_financial_consent,
  funding_consent_version,
  funding_consent_granted_at,
  funding_consent_granted_by,
  funding_consent_revoked_at,
  funding_consent_revoked_by
) ON tenants TO barakah_app;

-- Ensure platform admin role has read-only SELECT on financial tables (gated in API by funding_financial_consent = true)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'accounts',
    'journal_entries',
    'journal_lines',
    'sales_invoices',
    'bills',
    'receipts',
    'supplier_payments',
    'expense_claims',
    'bank_accounts',
    'contacts',
    'fixed_assets',
    'payroll_runs'
  ]
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = tbl
    ) THEN
      EXECUTE format('GRANT SELECT ON %I TO barakah_platform', tbl);
    END IF;
  END LOOP;
END $$;
