ALTER TABLE expense_claims
  ADD COLUMN reimbursed_at       TIMESTAMPTZ,
  ADD COLUMN reimbursed_entry_id UUID,
  ADD COLUMN reimbursed_by       UUID REFERENCES users(id);
