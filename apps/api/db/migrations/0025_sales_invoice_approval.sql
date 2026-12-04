ALTER TABLE sales_invoices ADD COLUMN workflow_id UUID;
CREATE INDEX sales_invoices_workflow_idx ON sales_invoices (tenant_id, workflow_id) WHERE workflow_id IS NOT NULL;
ALTER TABLE workflow_settings ADD COLUMN enabled BOOLEAN;
