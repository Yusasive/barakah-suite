-- Attachment blob storage (DB or S3/R2) & async malware scanning / quarantine (DOC-001, DOC-002).

ALTER TABLE attachments
  ALTER COLUMN content DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS storage_provider TEXT NOT NULL DEFAULT 'db'
    CHECK (storage_provider IN ('db', 's3')),
  ADD COLUMN IF NOT EXISTS storage_key TEXT,
  ADD COLUMN IF NOT EXISTS scan_status TEXT NOT NULL DEFAULT 'clean'
    CHECK (scan_status IN ('pending', 'clean', 'infected', 'failed')),
  ADD COLUMN IF NOT EXISTS scan_result TEXT,
  ADD COLUMN IF NOT EXISTS scanned_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS attachments_scan_pending_idx
  ON attachments (tenant_id, scan_status)
  WHERE scan_status = 'pending';

GRANT SELECT, UPDATE ON attachments TO barakah_app;
