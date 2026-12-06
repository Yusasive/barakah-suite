-- Settings gap: attendance clock-in devices. A device sends punches; each is matched to an employee by the user ID
-- enrolled on the device (the employee's staff number), and the day's first and last punch become clock-in and out.

CREATE TABLE attendance_devices (
  id            UUID        PRIMARY KEY,
  tenant_id     UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name          TEXT        NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  -- 'zkteco': a ZKTeco-style device using the ADMS push protocol, known by its serial number
  -- 'push':   any device or middleware calling the punch API with this device's token
  protocol      TEXT        NOT NULL CHECK (protocol IN ('zkteco', 'push')),
  serial_number TEXT        CHECK (serial_number ~ '^[A-Za-z0-9-]{4,40}$'),
  token_hash    TEXT,
  token_prefix  TEXT,
  is_active     BOOLEAN     NOT NULL DEFAULT true,
  last_seen_at  TIMESTAMPTZ,
  last_punch_at TIMESTAMPTZ,
  created_by    UUID        NOT NULL REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (protocol <> 'zkteco' OR serial_number IS NOT NULL),
  CHECK (protocol <> 'push' OR token_hash IS NOT NULL)
);
-- a serial number belongs to one device on the whole platform: it is how a ZKTeco device is recognised
CREATE UNIQUE INDEX attendance_devices_serial_idx ON attendance_devices (upper(serial_number)) WHERE serial_number IS NOT NULL;
CREATE INDEX attendance_devices_tenant_idx ON attendance_devices (tenant_id);

-- every punch received, matched or not, so nothing a device sent is lost and repeats are ignored
CREATE TABLE attendance_punches (
  id          UUID        PRIMARY KEY,
  tenant_id   UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  device_id   UUID        NOT NULL REFERENCES attendance_devices(id) ON DELETE CASCADE,
  pin         TEXT        NOT NULL CHECK (length(pin) BETWEEN 1 AND 40),
  employee_id UUID,
  punched_at  TIMESTAMPTZ NOT NULL,
  raw         TEXT        CHECK (length(raw) <= 300),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (device_id, pin, punched_at),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees (tenant_id, id)
);
CREATE INDEX attendance_punches_employee_idx ON attendance_punches (tenant_id, employee_id, punched_at);
CREATE INDEX attendance_punches_unmatched_idx ON attendance_punches (tenant_id, device_id) WHERE employee_id IS NULL;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['attendance_devices', 'attendance_punches'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I FOR ALL TO barakah_app
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    EXECUTE format('CREATE POLICY platform_read ON %I FOR SELECT TO barakah_platform USING (true)', t);
    EXECUTE format('GRANT SELECT ON %I TO barakah_platform', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON attendance_devices TO barakah_app;
GRANT SELECT, INSERT, UPDATE ON attendance_punches TO barakah_app;

ALTER TABLE attendance_records DROP CONSTRAINT IF EXISTS attendance_records_source_check;
ALTER TABLE attendance_records ADD CONSTRAINT attendance_records_source_check
  CHECK (source IN ('manual', 'web', 'csv', 'device'));
