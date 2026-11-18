-- Who made the sale. Chosen when a payment is received (on a quick sale, or a receipt), kept with the receipt so it prints on it
-- afterwards, and left empty when nobody is named.
ALTER TABLE receipts ADD COLUMN sales_person_id UUID REFERENCES users(id);
