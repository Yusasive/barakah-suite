-- Sales invoices can go through the approval workflow before they are issued to the customer. A company chooses whether
-- they do (workflow_settings.enabled; NULL means the workflow's own default). An invoice drafted while approval is on carries
-- the id of its workflow instance; one without it (drafted before, or a quick sale) is issued directly as it always was.
ALTER TABLE sales_invoices ADD COLUMN workflow_id UUID;
CREATE INDEX sales_invoices_workflow_idx ON sales_invoices (tenant_id, workflow_id) WHERE workflow_id IS NOT NULL;
ALTER TABLE workflow_settings ADD COLUMN enabled BOOLEAN;
