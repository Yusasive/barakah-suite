-- 0085_partner_ecosystem.sql
-- Revamped Barakah Suite Partner Ecosystem & Partner Hub (Release 1: Core)
-- Unifies platform_agents / agent_commissions / agent_payouts into the full Partner Programme
-- with onboarding (KYC, agreement, training), L1/L2 referrals, append-only commission ledger,
-- settlement batches, pipeline, attribution disputes, tickets & alerts.

-- 1. Extend platform_agents into unified partner profiles ----------------------------------------
ALTER TABLE platform_agents
  ADD COLUMN IF NOT EXISTS password_hash              TEXT,
  ADD COLUMN IF NOT EXISTS category                   TEXT NOT NULL DEFAULT 'referral'
    CHECK (category IN ('referral', 'strategic', 'channel')),
  ADD COLUMN IF NOT EXISTS organization_name          TEXT,
  ADD COLUMN IF NOT EXISTS location_state             TEXT,
  ADD COLUMN IF NOT EXISTS location_city              TEXT,
  ADD COLUMN IF NOT EXISTS onboarding_stage           TEXT NOT NULL DEFAULT 'applied'
    CHECK (onboarding_stage IN ('applied', 'kyc_review', 'agreement_pending', 'training_pending', 'active', 'rejected')),
  ADD COLUMN IF NOT EXISTS lifecycle_status           TEXT NOT NULL DEFAULT 'active'
    CHECK (lifecycle_status IN ('active', 'underperforming', 'inactive_30d', 'dormant_60d', 'suspended', 'terminated')),
  ADD COLUMN IF NOT EXISTS tier                       TEXT NOT NULL DEFAULT 'registered'
    CHECK (tier IN ('registered', 'bronze', 'silver', 'gold', 'platinum', 'elite')),
  ADD COLUMN IF NOT EXISTS is_certified               BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS certified_at               TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS kyc_status                 TEXT NOT NULL DEFAULT 'pending'
    CHECK (kyc_status IN ('pending', 'submitted', 'approved', 'correction_requested', 'rejected')),
  ADD COLUMN IF NOT EXISTS kyc_id_type                TEXT,
  ADD COLUMN IF NOT EXISTS kyc_id_number              TEXT,
  ADD COLUMN IF NOT EXISTS kyc_cac_number             TEXT,
  ADD COLUMN IF NOT EXISTS kyc_notes                  TEXT,
  ADD COLUMN IF NOT EXISTS kyc_reviewed_by            UUID REFERENCES platform_users(id),
  ADD COLUMN IF NOT EXISTS kyc_reviewed_at            TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS bank_verified              BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS agreement_version          TEXT,
  ADD COLUMN IF NOT EXISTS agreement_signed_at        TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS agreement_signature_name   TEXT,
  ADD COLUMN IF NOT EXISTS training_completed_at      TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS partner_referral_code      TEXT,
  ADD COLUMN IF NOT EXISTS recruited_by_partner_id    UUID REFERENCES platform_agents(id),
  ADD COLUMN IF NOT EXISTS activated_at               TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_meaningful_activity_at TIMESTAMPTZ;

-- Prevent self-referral on L2 recruiting
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'platform_agents_no_self_recruit'
  ) THEN
    ALTER TABLE platform_agents
      ADD CONSTRAINT platform_agents_no_self_recruit
      CHECK (recruited_by_partner_id IS DISTINCT FROM id);
  END IF;
END $$;

-- Backfill existing agents as already active partners with a dedicated partner recruitment code
UPDATE platform_agents
   SET onboarding_stage = 'active',
       kyc_status = 'approved',
       activated_at = COALESCE(activated_at, created_at),
       partner_referral_code = COALESCE(partner_referral_code, 'PRT-' || referral_code)
 WHERE onboarding_stage = 'applied' AND created_by IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS platform_agents_partner_ref_code_uidx
  ON platform_agents (UPPER(partner_referral_code))
  WHERE partner_referral_code IS NOT NULL;

CREATE INDEX IF NOT EXISTS platform_agents_recruited_by_idx
  ON platform_agents (recruited_by_partner_id)
  WHERE recruited_by_partner_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS platform_agents_stage_idx
  ON platform_agents (onboarding_stage, kyc_status, status);

-- 2. Partner Auth Sessions -----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS partner_sessions (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id    UUID        NOT NULL REFERENCES platform_agents(id) ON DELETE CASCADE,
  refresh_hash  TEXT        NOT NULL UNIQUE,
  user_agent    TEXT,
  ip            TEXT,
  expires_at    TIMESTAMPTZ NOT NULL,
  revoked_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS partner_sessions_partner_idx ON partner_sessions (partner_id, expires_at DESC);

-- 3. Versioned Commission Rate Schedules ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS partner_commission_rates (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  version        INTEGER     NOT NULL,
  category       TEXT        NOT NULL DEFAULT 'all' CHECK (category IN ('all', 'referral', 'strategic', 'channel')),
  l1_year1_bps   INTEGER     NOT NULL DEFAULT 1000 CHECK (l1_year1_bps BETWEEN 0 AND 5000),
  l1_later_bps   INTEGER     NOT NULL DEFAULT 500  CHECK (l1_later_bps BETWEEN 0 AND 5000),
  l2_year1_bps   INTEGER     NOT NULL DEFAULT 300  CHECK (l2_year1_bps BETWEEN 0 AND 2000),
  l2_later_bps   INTEGER     NOT NULL DEFAULT 150  CHECK (l2_later_bps BETWEEN 0 AND 2000),
  l2_base        TEXT        NOT NULL DEFAULT 'l1_commission'
    CHECK (l2_base IN ('l1_commission', 'subscription_revenue')),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_by    UUID        REFERENCES platform_users(id),
  notes          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS partner_commission_rates_cat_ver_uidx
  ON partner_commission_rates (category, version);

INSERT INTO partner_commission_rates (version, category, l1_year1_bps, l1_later_bps, l2_year1_bps, l2_later_bps, l2_base, notes)
SELECT 1, 'all', 1000, 500, 300, 150, 'l1_commission', 'Default Revamped Partner Programme v1 schedule (10%/5% L1, 3%/1.5% L2 of L1 commission)'
WHERE NOT EXISTS (SELECT 1 FROM partner_commission_rates WHERE category = 'all' AND version = 1);

-- 4. Partner Settlement Batches (monthly review -> available balance) ----------------------------
CREATE TABLE IF NOT EXISTS partner_settlement_batches (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  period_year  INTEGER     NOT NULL CHECK (period_year BETWEEN 2020 AND 2100),
  period_month INTEGER     NOT NULL CHECK (period_month BETWEEN 1 AND 12),
  status       TEXT        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'cancelled')),
  total_kobo   BIGINT      NOT NULL DEFAULT 0,
  entry_count  INTEGER     NOT NULL DEFAULT 0,
  initiated_by UUID        REFERENCES platform_users(id),
  approved_by  UUID        REFERENCES platform_users(id),
  approved_at  TIMESTAMPTZ,
  notes        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS partner_settlement_batches_period_idx
  ON partner_settlement_batches (period_year DESC, period_month DESC, created_at DESC);

-- 5. Extend agent_commissions & agent_payouts for L1/L2 and partner-initiated payouts ------------
ALTER TABLE agent_commissions
  ADD COLUMN IF NOT EXISTS level             SMALLINT NOT NULL DEFAULT 1 CHECK (level IN (1, 2)),
  ADD COLUMN IF NOT EXISTS source_partner_id UUID REFERENCES platform_agents(id),
  ADD COLUMN IF NOT EXISTS rate_version_id   UUID REFERENCES partner_commission_rates(id),
  ADD COLUMN IF NOT EXISTS settlement_batch_id UUID REFERENCES partner_settlement_batches(id);

CREATE UNIQUE INDEX IF NOT EXISTS agent_commissions_payment_partner_lvl_uidx
  ON agent_commissions (agent_id, payment_id, level)
  WHERE payment_id IS NOT NULL;

ALTER TABLE agent_payouts
  ADD COLUMN IF NOT EXISTS requested_by_partner BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS initiated_by         UUID REFERENCES platform_users(id),
  ADD COLUMN IF NOT EXISTS failure_reason       TEXT;

-- 6. Append-Only Partner Commission Ledger -------------------------------------------------------
-- Tracks accrual, reversal, settlement, reservation, payout, release, bonus.
CREATE TABLE IF NOT EXISTS partner_commission_ledger (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id          UUID        NOT NULL REFERENCES platform_agents(id) ON DELETE CASCADE,
  entry_type          TEXT        NOT NULL CHECK (entry_type IN ('accrual', 'reversal', 'settlement', 'reservation', 'payout', 'release', 'bonus')),
  bucket              TEXT        NOT NULL CHECK (bucket IN ('pending', 'available', 'reserved', 'paid')),
  amount_kobo         BIGINT      NOT NULL,
  level               SMALLINT    CHECK (level IN (1, 2)),
  source_partner_id   UUID        REFERENCES platform_agents(id),
  tenant_id           UUID        REFERENCES tenants(id) ON DELETE SET NULL,
  payment_id          UUID,
  commission_id       UUID        REFERENCES agent_commissions(id) ON DELETE SET NULL,
  payout_id           UUID        REFERENCES agent_payouts(id) ON DELETE SET NULL,
  settlement_batch_id UUID        REFERENCES partner_settlement_batches(id) ON DELETE SET NULL,
  rate_version_id     UUID        REFERENCES partner_commission_rates(id),
  reference           TEXT        NOT NULL,
  actor_type          TEXT        NOT NULL CHECK (actor_type IN ('system', 'partner', 'staff')),
  actor_id            UUID,
  notes               TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS partner_ledger_partner_idx
  ON partner_commission_ledger (partner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS partner_ledger_bucket_idx
  ON partner_commission_ledger (partner_id, bucket);
CREATE UNIQUE INDEX IF NOT EXISTS partner_ledger_unique_payment_accrual
  ON partner_commission_ledger (partner_id, payment_id, level)
  WHERE entry_type = 'accrual' AND payment_id IS NOT NULL;

-- Enforce append-only immutability on partner_commission_ledger
CREATE OR REPLACE FUNCTION prevent_partner_ledger_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'partner_commission_ledger is append-only; use reversal or release entries instead';
END;
$$;

DROP TRIGGER IF EXISTS partner_ledger_no_update ON partner_commission_ledger;
CREATE TRIGGER partner_ledger_no_update
  BEFORE UPDATE OR DELETE ON partner_commission_ledger
  FOR EACH ROW EXECUTE FUNCTION prevent_partner_ledger_mutation();

-- 7. Partner Prospects / Customer Pipeline -------------------------------------------------------
CREATE TABLE IF NOT EXISTS partner_prospects (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id       UUID        NOT NULL REFERENCES platform_agents(id) ON DELETE CASCADE,
  business_name    TEXT        NOT NULL,
  contact_name     TEXT,
  contact_email    TEXT,
  contact_phone    TEXT,
  stage            TEXT        NOT NULL DEFAULT 'prospect'
    CHECK (stage IN ('prospect', 'contacted', 'demo', 'registered', 'onboarded', 'paying', 'lost')),
  tenant_id        UUID        REFERENCES tenants(id) ON DELETE SET NULL,
  next_action      TEXT,
  next_action_date DATE,
  notes            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS partner_prospects_partner_idx
  ON partner_prospects (partner_id, stage, updated_at DESC);

-- 8. Customer Attribution Disputes & Reassignments -----------------------------------------------
CREATE TABLE IF NOT EXISTS partner_attribution_disputes (
  id                    UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  requesting_partner_id UUID        NOT NULL REFERENCES platform_agents(id) ON DELETE CASCADE,
  current_referral_code TEXT,
  reason                TEXT        NOT NULL,
  status                TEXT        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'approved', 'rejected')),
  resolution_notes      TEXT,
  reviewed_by           UUID        REFERENCES platform_users(id),
  reviewed_at           TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS partner_disputes_status_idx
  ON partner_attribution_disputes (status, created_at DESC);

-- 9. Partner Support Tickets & Alerts ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS partner_tickets (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id  UUID        NOT NULL REFERENCES platform_agents(id) ON DELETE CASCADE,
  subject     TEXT        NOT NULL,
  category    TEXT        NOT NULL DEFAULT 'general'
    CHECK (category IN ('general', 'commission', 'payout', 'kyc', 'attribution', 'technical')),
  message     TEXT        NOT NULL,
  status      TEXT        NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
  priority    TEXT        NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low', 'normal', 'high')),
  admin_reply TEXT,
  assigned_to UUID        REFERENCES platform_users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS partner_tickets_partner_idx ON partner_tickets (partner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS partner_tickets_status_idx  ON partner_tickets (status, created_at DESC);

CREATE TABLE IF NOT EXISTS partner_alerts (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID        REFERENCES platform_agents(id) ON DELETE CASCADE,
  kind       TEXT        NOT NULL DEFAULT 'campaign'
    CHECK (kind IN ('renewal', 'commission', 'campaign', 'release', 'training', 'kyc', 'payout')),
  title      TEXT        NOT NULL,
  body       TEXT        NOT NULL,
  read_at    TIMESTAMPTZ,
  created_by UUID        REFERENCES platform_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS partner_alerts_partner_idx ON partner_alerts (partner_id, created_at DESC);

-- 10. Grants to barakah_platform -----------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON partner_sessions TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON partner_commission_rates TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON partner_settlement_batches TO barakah_platform;
GRANT SELECT, INSERT ON partner_commission_ledger TO barakah_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON partner_prospects TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON partner_attribution_disputes TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON partner_tickets TO barakah_platform;
GRANT SELECT, INSERT, UPDATE ON partner_alerts TO barakah_platform;

-- Also ensure super_admin, finance, kyc_reviewer, support roles have partner management permissions
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'platform_roles'
  ) THEN
    UPDATE platform_roles
       SET permissions = array_append(permissions, 'partners:manage'),
           updated_at = now()
     WHERE key IN ('super_admin', 'finance')
       AND NOT ('partners:manage' = ANY(permissions));

    UPDATE platform_roles
       SET permissions = array_append(permissions, 'partners:read'),
           updated_at = now()
     WHERE key IN ('kyc_reviewer', 'support')
       AND NOT ('partners:read' = ANY(permissions));
  END IF;
END $$;
