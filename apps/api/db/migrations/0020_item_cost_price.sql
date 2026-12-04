ALTER TABLE items ADD COLUMN cost_price BIGINT CHECK (cost_price IS NULL OR cost_price >= 0);
