-- 0104_partner_categories_and_removal.sql
-- Partner categories become a list staff manage in the Admin Console, instead of the fixed
-- referral / strategic / channel set. Partners can also be removed: deleted outright when they
-- have no history, archived (kept, hidden, locked out) when commissions or referrals point at them.

-- 1. The category list ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS partner_categories (
  key         TEXT        PRIMARY KEY
              CHECK (key ~ '^[a-z][a-z0-9_]{1,39}$' AND key <> 'all'),  -- 'all' is the rate fallback
  label       TEXT        NOT NULL CHECK (length(btrim(label)) BETWEEN 2 AND 60),
  description TEXT        CHECK (description IS NULL OR length(description) <= 300),
  is_active   BOOLEAN     NOT NULL DEFAULT true,
  created_by  UUID        REFERENCES platform_users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS partner_categories_label_uidx
  ON partner_categories (lower(btrim(label)));

INSERT INTO partner_categories (key, label, description) VALUES
  ('referral',  'Referral',  'For individuals who refer businesses.'),
  ('strategic', 'Strategic', 'For influencers and community voices.'),
  ('channel',   'Channel',   'For companies, such as accounting firms.')
ON CONFLICT (key) DO NOTHING;

GRANT SELECT, INSERT, UPDATE ON partner_categories TO barakah_platform;

-- 2. Partners and commission rates point at the list, not a fixed set ----------------------------
ALTER TABLE platform_agents DROP CONSTRAINT IF EXISTS platform_agents_category_check;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_agents_category_fk') THEN
    ALTER TABLE platform_agents
      ADD CONSTRAINT platform_agents_category_fk
      FOREIGN KEY (category) REFERENCES partner_categories (key) ON UPDATE CASCADE;
  END IF;
END $$;

-- Rates also allow 'all' (the fallback schedule), so a foreign key cannot express it: a trigger does.
ALTER TABLE partner_commission_rates DROP CONSTRAINT IF EXISTS partner_commission_rates_category_check;
CREATE OR REPLACE FUNCTION partner_commission_rates_category_known() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.category <> 'all'
     AND NOT EXISTS (SELECT 1 FROM partner_categories WHERE key = NEW.category) THEN
    RAISE EXCEPTION 'Unknown partner category %', NEW.category USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS partner_commission_rates_category_known ON partner_commission_rates;
CREATE TRIGGER partner_commission_rates_category_known
  BEFORE INSERT OR UPDATE OF category ON partner_commission_rates
  FOR EACH ROW EXECUTE FUNCTION partner_commission_rates_category_known();

-- 3. Removing partners ---------------------------------------------------------------------------
ALTER TABLE platform_agents
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES platform_users(id);

-- A partner with no history is deleted outright; the API checks there is none first.
GRANT DELETE ON platform_agents TO barakah_platform;
