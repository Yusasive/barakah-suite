-- A category on customers and suppliers (Retail, Wholesale, Local supplier, Distributor ...), to group and filter them.
ALTER TABLE contacts ADD COLUMN category TEXT CHECK (category IS NULL OR char_length(btrim(category)) BETWEEN 1 AND 60);
CREATE INDEX contacts_category_idx ON contacts (tenant_id, lower(category)) WHERE category IS NOT NULL;

-- Which income account each line of an invoice earns into (Product sales, Service income ...). NULL means the company's default
-- sales revenue account, which is what every invoice written before this used.
ALTER TABLE sales_invoice_lines ADD COLUMN revenue_account_id UUID;

-- The bank account a customer's payment went into (NULL: cash, or the main account when no bank was named).
ALTER TABLE receipts ADD COLUMN bank_account_id UUID;

-- A payment out can be for something other than a supplier's bills: rent, transport, utilities. It then names the expense account.
ALTER TABLE supplier_payments ADD COLUMN expense_account_id UUID;
