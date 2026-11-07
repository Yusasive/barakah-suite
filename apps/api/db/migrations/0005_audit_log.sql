-- Audit log (PRD AUD-001 to AUD-006, TRD 6.4 and 11.6). Append-only, monthly partitions, tenant-isolated.

CREATE TABLE audit_log (
  id           UUID NOT NULL,
  tenant_id    UUID,                                   -- NULL for events with no company (failed sign-in, platform staff)
  actor_type   TEXT NOT NULL CHECK (actor_type IN ('tenant_user','platform_user','system','anonymous')),
  actor_id     UUID,
  actor_role   TEXT,
  branch_id    UUID,
  module       TEXT NOT NULL,
  action       TEXT NOT NULL,                          -- create, update, delete, approve, login, login_failed, export, ...
  category     TEXT NOT NULL DEFAULT 'data' CHECK (category IN ('security','financial','data','access')),
  entity_type  TEXT,
  entity_id    UUID,
  summary      TEXT,
  changes      JSONB,                                  -- {"field": {"from": x, "to": y}}, secrets already removed
  ip           INET,
  source       TEXT NOT NULL CHECK (source IN ('web','api','system')),
  request_id   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

-- A default partition guarantees an insert can never fail for want of a partition.
CREATE TABLE audit_log_default PARTITION OF audit_log DEFAULT;

-- Creates the monthly partition containing the given date, if it is missing. Run by migrations and a monthly maintenance job,
-- never by the application role. If the job fell behind and the default partition already holds rows for that month, they are
-- moved into the new partition (Postgres refuses to create it otherwise). The immutability trigger is paused only for that move,
-- inside one transaction, and only for rows that are being relocated unchanged.
CREATE FUNCTION ensure_audit_partition(d DATE) RETURNS void AS $$
DECLARE start_d DATE := date_trunc('month', d)::date; end_d DATE := (date_trunc('month', d) + interval '1 month')::date; name TEXT; moved BIGINT;
BEGIN
  name := 'audit_log_' || to_char(start_d, 'YYYY_MM');
  IF to_regclass(name) IS NOT NULL THEN RETURN; END IF;
  DROP TABLE IF EXISTS pg_temp.audit_move;
  CREATE TEMP TABLE audit_move AS SELECT * FROM audit_log_default WHERE created_at >= start_d AND created_at < end_d;
  GET DIAGNOSTICS moved = ROW_COUNT;
  IF moved > 0 THEN
    ALTER TABLE audit_log_default DISABLE TRIGGER trg_audit_immutable;
    DELETE FROM audit_log_default WHERE created_at >= start_d AND created_at < end_d;
    ALTER TABLE audit_log_default ENABLE TRIGGER trg_audit_immutable;
  END IF;
  EXECUTE format('CREATE TABLE %I PARTITION OF audit_log FOR VALUES FROM (%L) TO (%L)', name, start_d, end_d);
  IF moved > 0 THEN INSERT INTO audit_log SELECT * FROM audit_move; END IF;
  DROP TABLE audit_move;
END $$ LANGUAGE plpgsql;
REVOKE ALL ON FUNCTION ensure_audit_partition(DATE) FROM PUBLIC;

SELECT ensure_audit_partition((CURRENT_DATE + (n || ' month')::interval)::date) FROM generate_series(0, 3) AS n;

CREATE INDEX audit_log_tenant_time_idx   ON audit_log (tenant_id, created_at DESC, id DESC);
CREATE INDEX audit_log_entity_idx        ON audit_log (tenant_id, entity_type, entity_id) WHERE entity_id IS NOT NULL;
CREATE INDEX audit_log_actor_idx         ON audit_log (tenant_id, actor_id, created_at DESC) WHERE actor_id IS NOT NULL;

-- Nobody can edit or delete an entry through any route (PRD AUD-003): no privilege, plus triggers as a second wall.
CREATE FUNCTION audit_forbid_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% on audit_log is not allowed: the audit log is append-only', TG_OP USING ERRCODE = 'integrity_constraint_violation';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_audit_immutable BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_forbid_change();

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON audit_log FOR ALL TO barakah_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
-- Events with no company can be written by the application but are never readable by it.
CREATE POLICY no_company_insert ON audit_log FOR INSERT TO barakah_app WITH CHECK (tenant_id IS NULL);
CREATE POLICY platform_read ON audit_log FOR SELECT TO barakah_platform USING (true);

GRANT SELECT, INSERT ON audit_log TO barakah_app;
GRANT SELECT ON audit_log TO barakah_platform;
