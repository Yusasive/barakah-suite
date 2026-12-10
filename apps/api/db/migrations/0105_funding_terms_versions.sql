-- 0105_funding_terms_versions.sql
-- The Funding Terms and Conditions become text staff edit and publish from the Admin Console.
-- Every published version is kept: a business's consent records the version it agreed to
-- (tenants.funding_consent_version), so the exact wording it saw can always be shown again.

CREATE TABLE IF NOT EXISTS funding_terms_versions (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  version      TEXT        UNIQUE CHECK (version IS NULL OR version ~ '^[0-9A-Za-z._-]{3,60}$'),
  status       TEXT        NOT NULL CHECK (status IN ('draft', 'published', 'superseded')),
  title        TEXT        NOT NULL CHECK (length(btrim(title)) BETWEEN 3 AND 160),
  lead         TEXT        CHECK (lead IS NULL OR length(lead) <= 400),
  body         TEXT        NOT NULL CHECK (length(btrim(body)) BETWEEN 20 AND 60000),
  change_note  TEXT        CHECK (change_note IS NULL OR length(change_note) <= 500),
  created_by   UUID        REFERENCES platform_users(id),
  updated_by   UUID        REFERENCES platform_users(id),
  published_by UUID        REFERENCES platform_users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ,
  -- a draft has no version yet; anything published has one and a publish time
  CHECK ((status = 'draft') = (version IS NULL)),
  CHECK ((status = 'draft') = (published_at IS NULL))
);

-- at most one draft being edited, and exactly one version in force once anything is published
CREATE UNIQUE INDEX IF NOT EXISTS funding_terms_one_draft_uidx
  ON funding_terms_versions ((true)) WHERE status = 'draft';
CREATE UNIQUE INDEX IF NOT EXISTS funding_terms_one_published_uidx
  ON funding_terms_versions ((true)) WHERE status = 'published';

-- Published text never changes: a correction is a new version.
CREATE OR REPLACE FUNCTION funding_terms_published_frozen() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' AND (
       NEW.body IS DISTINCT FROM OLD.body OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.lead IS DISTINCT FROM OLD.lead OR NEW.version IS DISTINCT FROM OLD.version
       OR NEW.published_at IS DISTINCT FROM OLD.published_at) THEN
    RAISE EXCEPTION 'Published funding terms cannot be edited; publish a new version instead';
  END IF;
  IF OLD.status = 'superseded' AND NEW.status <> 'superseded' THEN
    RAISE EXCEPTION 'A superseded version of the funding terms cannot be brought back';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS funding_terms_published_frozen ON funding_terms_versions;
CREATE TRIGGER funding_terms_published_frozen
  BEFORE UPDATE ON funding_terms_versions
  FOR EACH ROW EXECUTE FUNCTION funding_terms_published_frozen();

-- Platform staff edit and publish; drafts may be discarded, published versions never deleted.
GRANT SELECT, INSERT, UPDATE ON funding_terms_versions TO barakah_platform;
GRANT DELETE ON funding_terms_versions TO barakah_platform;
CREATE OR REPLACE FUNCTION funding_terms_only_drafts_deleted() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'Published funding terms are kept for the record and cannot be deleted';
  END IF;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS funding_terms_only_drafts_deleted ON funding_terms_versions;
CREATE TRIGGER funding_terms_only_drafts_deleted
  BEFORE DELETE ON funding_terms_versions
  FOR EACH ROW EXECUTE FUNCTION funding_terms_only_drafts_deleted();

-- The app reads the version in force (public terms page, and to record a business's consent).
GRANT SELECT ON funding_terms_versions TO barakah_app;

-- The first version: the wording the site carried before this table, under the version name
-- consents were already being recorded with.
INSERT INTO funding_terms_versions (version, status, title, lead, body, change_note, published_at)
SELECT '2026.12-funding-tc', 'published', 'Funding Terms and Conditions',
  'What happens when your business applies for Shari’ah-compliant funding through Barakah Suite, and what you agree to share.',
  $terms$## 1. About these terms

These terms apply when a business using Barakah Suite prepares or submits a funding application (for example Mudarabah, Musharakah, Murabahah or Qard Hasan) through the Halal Finance area of the app. They sit alongside the terms you accepted when you opened your Barakah Suite account.

## 2. Access to your financial records {#financial-records}

By clicking “Submit Application” and then “Agree and Continue”, you consent to granting Barakah Suite access to your business’s financial records so that your application can be assessed. This covers:

- your ledger, trial balance, income and expenses;
- cash and bank account balances recorded in Barakah Suite;
- invoices, bills, receipts and journal entries;
- payroll runs and fixed assets;
- your verified KYC details, Barakah Amanah Index and compliance profile.

Authorised Barakah staff can view these records in the Barakah Admin Console, and we may share what is needed with the financing partner reviewing your application. Every time staff open your records, the view is written to an audit log.

## 3. Withdrawing your consent

You can withdraw this access at any time from the Funding page in the app. Once withdrawn, staff can no longer open your financial records. Withdrawing consent may stop an application that is still being reviewed from going further.

## 4. No guarantee of funding

Being able to apply does not guarantee funding. Each financing partner decides independently whether to approve an application and on what terms.

## 5. Accuracy of what you submit

You confirm that the information and documents in your application are true and complete to the best of your knowledge, and you will tell us promptly if anything material changes.

## 6. Questions

Write to [support@barakahsuite.com](mailto:support@barakahsuite.com) or [contact us](/contact).$terms$,
  'First version, carried over from the website.',
  now()
WHERE NOT EXISTS (SELECT 1 FROM funding_terms_versions WHERE status <> 'draft');
