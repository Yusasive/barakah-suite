-- Paying an invoice online (ACC-050). A business is paid straight into its own bank account: the payment provider holds a
-- "subaccount" for it, and card payments are settled there, never through the platform.
CREATE TABLE payment_accounts (
  tenant_id       UUID PRIMARY KEY REFERENCES tenants(id),
  provider        TEXT NOT NULL,
  subaccount_code TEXT NOT NULL,
  bank_code       TEXT NOT NULL,
  bank_name       TEXT NOT NULL,
  account_last4   TEXT NOT NULL CHECK (account_last4 ~ '^\d{4}$'),     -- the full number is never kept here
  account_name    TEXT NOT NULL,
  is_enabled      BOOLEAN NOT NULL DEFAULT true,
  created_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Each time a customer starts paying, one row. It is settled once, whether the customer returns or only the provider's message arrives.
CREATE TABLE invoice_payment_attempts (
  id           UUID PRIMARY KEY,
  tenant_id    UUID NOT NULL REFERENCES tenants(id),
  invoice_id   UUID NOT NULL,
  reference    TEXT NOT NULL UNIQUE,
  amount       BIGINT NOT NULL CHECK (amount > 0),
  currency     TEXT NOT NULL DEFAULT 'NGN',
  payer_email  TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','rejected')),
  provider_ref TEXT UNIQUE,                                              -- the provider's own transaction id: one payment can never be applied twice
  receipt_id   UUID,
  note         TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  settled_at   TIMESTAMPTZ,
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES sales_invoices (tenant_id, id)
);
CREATE INDEX invoice_payment_attempts_invoice_idx ON invoice_payment_attempts (tenant_id, invoice_id, created_at DESC);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['payment_accounts', 'invoice_payment_attempts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I FOR ALL TO barakah_app
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    EXECUTE format('CREATE POLICY platform_read ON %I FOR SELECT TO barakah_platform USING (true)', t);
    EXECUTE format('GRANT SELECT ON %I TO barakah_platform', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON payment_accounts TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON invoice_payment_attempts TO barakah_app;
