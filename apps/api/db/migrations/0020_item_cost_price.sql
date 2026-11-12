-- What an item costs to buy, when the business knows it. The catalogue's price is what it sells for, so a bill line must not
-- be filled from that: it is filled from this, or only the description is suggested when there is no cost.
ALTER TABLE items ADD COLUMN cost_price BIGINT CHECK (cost_price IS NULL OR cost_price >= 0);
