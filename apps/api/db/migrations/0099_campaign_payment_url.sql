-- Allow each fundraising appeal/campaign to carry an optional online payment link
-- (e.g. Paystack, Flutterwave, Remita, or bank payment page URL) shown on the public appeal page.
ALTER TABLE islamic_campaigns
  ADD COLUMN IF NOT EXISTS payment_url TEXT;
