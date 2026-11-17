-- An employee-paid expense is posted when it is approved (expense up, "Employee reimbursements payable" up). Paying the
-- employee back is a second entry (payable down, cash or bank down), recorded here.
ALTER TABLE expense_claims
  ADD COLUMN reimbursed_at       TIMESTAMPTZ,
  ADD COLUMN reimbursed_entry_id UUID,
  ADD COLUMN reimbursed_by       UUID REFERENCES users(id);
