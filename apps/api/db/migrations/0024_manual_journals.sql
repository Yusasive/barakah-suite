-- Manual journals as documents that need approval before they reach the books: a draft is written, someone else approves it
-- (the "journal" workflow), and only then is it posted. A journal can also be a reversal of an earlier manual journal: it
-- holds no lines of its own, and on posting the ledger writes the mirror entry.
CREATE TABLE manual_journals (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id),
  number            TEXT NOT NULL,
  entry_date        DATE NOT NULL,
  memo              TEXT NOT NULL CHECK (char_length(btrim(memo)) BETWEEN 3 AND 300),
  lines             JSONB,
  reverses_entry_id UUID,
  workflow_id       UUID NOT NULL,
  entry_id          UUID,
  created_by        UUID NOT NULL REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  posted_at         TIMESTAMPTZ,
  UNIQUE (tenant_id, number),
  UNIQUE (tenant_id, id),
  CHECK ((lines IS NULL) <> (reverses_entry_id IS NULL)),
  FOREIGN KEY (tenant_id, reverses_entry_id) REFERENCES journal_entries (tenant_id, id),
  FOREIGN KEY (tenant_id, entry_id) REFERENCES journal_entries (tenant_id, id)
);
CREATE INDEX manual_journals_created_idx ON manual_journals (tenant_id, created_at DESC);
CREATE INDEX manual_journals_reverses_idx ON manual_journals (tenant_id, reverses_entry_id) WHERE reverses_entry_id IS NOT NULL;
ALTER TABLE manual_journals ENABLE ROW LEVEL SECURITY;
ALTER TABLE manual_journals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON manual_journals FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON manual_journals TO barakah_app;
