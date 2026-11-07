-- Approval workflow engine (PRD WF-001 to WF-005, RBAC-007, TRD 7.4) and the outbox for domain events.

-- Per-company tuning of each built-in workflow (WF-002).
CREATE TABLE workflow_settings (
  tenant_id            UUID NOT NULL REFERENCES tenants(id),
  doc_type             TEXT NOT NULL,
  steps                SMALLINT NOT NULL DEFAULT 1 CHECK (steps IN (1, 2)),         -- approvals always required
  threshold            BIGINT CHECK (threshold IS NULL OR threshold >= 0),           -- kobo: above this, a second approval is needed
  approver_role_id     UUID,                                                         -- optional: only this role may approve
  separation_of_duties BOOLEAN NOT NULL DEFAULT true,                                -- the creator cannot approve
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, doc_type),
  FOREIGN KEY (tenant_id, approver_role_id) REFERENCES roles (tenant_id, id)
);

-- One workflow instance per business document.
CREATE TABLE workflow_instances (
  id                 UUID PRIMARY KEY,
  tenant_id          UUID NOT NULL REFERENCES tenants(id),
  doc_type           TEXT NOT NULL,
  doc_id             UUID NOT NULL,
  state              TEXT NOT NULL,
  version            INTEGER NOT NULL DEFAULT 1,
  created_by         UUID NOT NULL REFERENCES users(id),
  title              TEXT NOT NULL,
  amount             BIGINT CHECK (amount IS NULL OR amount >= 0),
  currency           CHAR(3) NOT NULL DEFAULT 'NGN',
  branch_id          UUID,
  required_approvals SMALLINT NOT NULL DEFAULT 1,
  approvals          JSONB NOT NULL DEFAULT '[]',                                    -- [{userId, at, comment}] for the current round
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, doc_type, doc_id),
  UNIQUE (tenant_id, id)
);
CREATE INDEX workflow_instances_state_idx   ON workflow_instances (tenant_id, state, created_at);
CREATE INDEX workflow_instances_creator_idx ON workflow_instances (tenant_id, created_by);

-- Every transition: who, when, from, to, and an optional comment (WF-004). Append-only.
CREATE TABLE workflow_history (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  instance_id UUID NOT NULL,
  from_state  TEXT,
  to_state    TEXT NOT NULL,
  action      TEXT NOT NULL,
  actor_id    UUID,
  comment     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, instance_id) REFERENCES workflow_instances (tenant_id, id)
);
CREATE INDEX workflow_history_instance_idx ON workflow_history (tenant_id, instance_id, created_at);

CREATE FUNCTION workflow_history_forbid_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% on workflow_history is not allowed: history is append-only', TG_OP USING ERRCODE = 'integrity_constraint_violation';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_workflow_history_immutable BEFORE UPDATE OR DELETE ON workflow_history FOR EACH ROW EXECUTE FUNCTION workflow_history_forbid_change();

-- Domain events, written in the same transaction as the change (TRD 7.14). A worker publishes them.
CREATE TABLE outbox_events (
  id             BIGSERIAL PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id),
  event_type     TEXT NOT NULL,
  aggregate_type TEXT NOT NULL,
  aggregate_id   UUID NOT NULL,
  payload        JSONB NOT NULL DEFAULT '{}',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at   TIMESTAMPTZ,
  attempts       INTEGER NOT NULL DEFAULT 0,
  last_error     TEXT
);
CREATE INDEX outbox_unpublished_idx ON outbox_events (id) WHERE published_at IS NULL;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['workflow_settings','workflow_instances','workflow_history','outbox_events']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I FOR ALL TO barakah_app
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    EXECUTE format('CREATE POLICY platform_read ON %I FOR SELECT TO barakah_platform USING (true)', t);
    EXECUTE format('GRANT SELECT ON %I TO barakah_platform', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON workflow_settings, workflow_instances TO barakah_app;
GRANT SELECT, INSERT ON workflow_history TO barakah_app;
GRANT SELECT, INSERT ON outbox_events TO barakah_app;
GRANT USAGE ON SEQUENCE outbox_events_id_seq TO barakah_app;
