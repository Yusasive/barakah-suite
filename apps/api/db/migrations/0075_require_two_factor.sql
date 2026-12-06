-- A business can require every member to use two-step sign-in (SEC-09). Members without it can still sign in, but
-- can reach nothing except setting it up.
ALTER TABLE tenant_settings
  ADD COLUMN IF NOT EXISTS require_two_factor BOOLEAN NOT NULL DEFAULT false;
