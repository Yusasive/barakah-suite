-- The driver's phone number, printed on the waybill so the customer can call whoever is bringing the goods.
ALTER TABLE waybills ADD COLUMN IF NOT EXISTS driver_phone TEXT;
-- Set when the receiver confirmed delivery themselves by scanning the waybill's QR code.
ALTER TABLE waybills ADD COLUMN IF NOT EXISTS confirmed_by_scan BOOLEAN NOT NULL DEFAULT false;
