-- Leave goes to the employee's line manager first, then to HR. A request from someone with no line manager (or whose manager
-- has no login) goes straight to HR, as before. Requests already in the system are untouched: they have no manager step.
ALTER TABLE leave_requests
  ADD COLUMN manager_user_id     UUID REFERENCES users(id),
  ADD COLUMN manager_status      TEXT CHECK (manager_status IN ('pending','approved','rejected','skipped')),
  ADD COLUMN manager_note        TEXT,
  ADD COLUMN manager_decided_at  TIMESTAMPTZ,
  ADD CONSTRAINT leave_requests_manager_check
    CHECK ((manager_user_id IS NULL) = (manager_status IS NULL));

CREATE INDEX leave_requests_manager_idx
  ON leave_requests (tenant_id, manager_user_id, manager_status)
  WHERE manager_user_id IS NOT NULL;
