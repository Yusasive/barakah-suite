ALTER TABLE receipts ADD COLUMN sales_person_id UUID REFERENCES users(id);
