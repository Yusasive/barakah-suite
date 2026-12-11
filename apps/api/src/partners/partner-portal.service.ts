import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  REQUIRED_TRAINING_VIDEO_IDS,
  TRAINING_VIDEO_IDS,
  TRAINING_WATCH_PCT,
} from '@barakah/contracts';
import { DomainError } from '../common/domain-error.js';
import { type Env, ENV } from '../config/env.js';
import { PlatformDbService } from '../platform/admin/platform-db.service.js';
import { PartnerCommissionService } from './partner-commission.service.js';
import type { PartnerPrincipal } from './partner.guard.js';

// the Partner Handbook a partner accepts during setup (apps/partners/public/docs/barakah-suite-partner-handbook-v2.0.pdf)
export const CURRENT_AGREEMENT_VERSION = 'handbook-2.0';

@Injectable()
export class PartnerPortalService {
  constructor(
    @Inject(PlatformDbService) private readonly db: PlatformDbService,
    @Inject(PartnerCommissionService) private readonly commissions: PartnerCommissionService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async getDashboard(partner: PartnerPrincipal) {
    return this.db.tx(async (tx) => {
      const balances = await this.commissions.getBalances(tx, partner.id);

      const stats = (
        await tx.query<{
          total_referrals: number;
          active_subscribers: number;
          renewing_30d: number;
          direct_recruits: number;
          prospect_count: number;
          unread_alerts: number;
        }>(
          `SELECT
             (SELECT COUNT(DISTINCT t.id)::int FROM tenants t
               WHERE UPPER(COALESCE(t.referral_code,'')) = UPPER($1)) AS total_referrals,
             (SELECT COUNT(DISTINCT t.id)::int FROM tenants t
               JOIN subscriptions s ON s.tenant_id = t.id
               WHERE UPPER(COALESCE(t.referral_code,'')) = UPPER($1)
                 AND s.status = 'active') AS active_subscribers,
             (SELECT COUNT(DISTINCT t.id)::int FROM tenants t
               JOIN subscriptions s ON s.tenant_id = t.id
               WHERE UPPER(COALESCE(t.referral_code,'')) = UPPER($1)
                 AND s.status = 'active'
                 AND s.current_period_end BETWEEN now() AND now() + interval '30 days') AS renewing_30d,
             (SELECT COUNT(*)::int FROM platform_agents
               WHERE recruited_by_partner_id = $2) AS direct_recruits,
             (SELECT COUNT(*)::int FROM partner_prospects
               WHERE partner_id = $2 AND stage NOT IN ('paying', 'lost')) AS prospect_count,
             (SELECT COUNT(*)::int FROM partner_alerts
               WHERE (partner_id = $2 OR partner_id IS NULL) AND read_at IS NULL) AS unread_alerts`,
          [partner.referralCode, partner.id],
        )
      ).rows[0];

      // Monthly earnings series (last 6 months)
      const monthly = (
        await tx.query<{ month: string; earned_kobo: string }>(
          `SELECT to_char(date_trunc('month', created_at), 'YYYY-MM') AS month,
                  COALESCE(SUM(amount_kobo), 0)::text AS earned_kobo
             FROM partner_commission_ledger
            WHERE partner_id = $1
              AND entry_type IN ('accrual', 'reversal', 'bonus')
              AND created_at >= date_trunc('month', now()) - interval '5 months'
            GROUP BY 1
            ORDER BY 1 ASC`,
          [partner.id],
        )
      ).rows;

      const upcomingRenewals = (
        await tx.query<{
          tenant_id: string;
          company_name: string;
          plan_name: string | null;
          status: string;
          current_period_end: string | null;
        }>(
          `SELECT t.id AS tenant_id, t.name AS company_name, p.name AS plan_name,
                  s.status, s.current_period_end::text
             FROM tenants t
             JOIN subscriptions s ON s.tenant_id = t.id
             LEFT JOIN plan_versions pv ON pv.id = s.plan_version_id
             LEFT JOIN plans p ON p.id = pv.plan_id -- the name is the plan's; a version only holds its prices
            WHERE UPPER(COALESCE(t.referral_code,'')) = UPPER($1)
              AND s.status = 'active'
              AND s.current_period_end IS NOT NULL
            ORDER BY s.current_period_end ASC
            LIMIT 8`,
          [partner.referralCode],
        )
      ).rows;

      const rate = await this.commissions.activeRateForCategory(tx, partner.category);

      const recentAlerts = (
        await tx.query<{
          id: string;
          kind: string;
          title: string;
          body: string;
          is_broadcast: boolean;
          read_at: string | null;
          created_at: string;
        }>(
          `SELECT id, kind, title, body, (partner_id IS NULL) AS is_broadcast,
                  read_at::text, created_at::text
             FROM partner_alerts
            WHERE partner_id = $1 OR partner_id IS NULL
            ORDER BY created_at DESC
            LIMIT 5`,
          [partner.id],
        )
      ).rows;

      return {
        partner,
        balances,
        stats: {
          totalReferrals: stats?.total_referrals ?? 0,
          activeSubscribers: stats?.active_subscribers ?? 0,
          renewing30d: stats?.renewing_30d ?? 0,
          directRecruits: stats?.direct_recruits ?? 0,
          openProspects: stats?.prospect_count ?? 0,
          unreadAlerts: stats?.unread_alerts ?? 0,
        },
        monthlyEarnings: monthly,
        upcomingRenewals,
        recentAlerts,
        activeRate: rate,
        agreementVersion: CURRENT_AGREEMENT_VERSION,
      };
    });
  }

  async submitKyc(
    partner: PartnerPrincipal,
    input: {
      organizationName?: string;
      phone?: string;
      locationState?: string;
      locationCity?: string;
      kycIdType: string;
      kycIdNumber: string;
      kycCacNumber?: string;
      bankName: string;
      bankAccountNo: string;
      bankAccountName: string;
    },
  ) {
    return this.db.tx(async (tx) => {
      const nextStage = partner.onboardingStage === 'active' ? 'active' : 'kyc_review';
      await tx.query(
        `UPDATE platform_agents
            SET organization_name = COALESCE($2, organization_name),
                phone = COALESCE($3, phone),
                location_state = COALESCE($4, location_state),
                location_city = COALESCE($5, location_city),
                kyc_id_type = $6,
                kyc_id_number = $7,
                kyc_cac_number = $8,
                bank_name = $9,
                bank_account_no = $10,
                bank_account_name = $11,
                kyc_status = 'submitted',
                onboarding_stage = $12,
                updated_at = now()
          WHERE id = $1`,
        [
          partner.id,
          input.organizationName?.trim() || null,
          input.phone?.trim() || null,
          input.locationState?.trim() || null,
          input.locationCity?.trim() || null,
          input.kycIdType.trim(),
          input.kycIdNumber.trim(),
          input.kycCacNumber?.trim() || null,
          input.bankName.trim(),
          input.bankAccountNo.trim(),
          input.bankAccountName.trim(),
          nextStage,
        ],
      );
      return { kycStatus: 'submitted', onboardingStage: nextStage };
    });
  }

  async signAgreement(partner: PartnerPrincipal, input: { signatureName: string }) {
    if (!input.signatureName.trim()) {
      throw new DomainError('INVALID_INPUT', 400, 'Enter your full legal name to sign.');
    }
    return this.db.tx(async (tx) => {
      const nextStage =
        partner.onboardingStage === 'active'
          ? 'active'
          : partner.kycStatus === 'approved'
            ? partner.trainingCompletedAt
              ? 'active'
              : 'training_pending'
            : partner.onboardingStage;
      const activateNow = nextStage === 'active' && !partner.activatedAt;
      await tx.query(
        `UPDATE platform_agents
            SET agreement_version = $2,
                agreement_signature_name = $3,
                agreement_signed_at = now(),
                onboarding_stage = $4,
                activated_at = CASE WHEN $5 THEN now() ELSE activated_at END,
                updated_at = now()
          WHERE id = $1`,
        [partner.id, CURRENT_AGREEMENT_VERSION, input.signatureName.trim(), nextStage, activateNow],
      );
      return {
        agreementVersion: CURRENT_AGREEMENT_VERSION,
        onboardingStage: nextStage,
        activated: activateNow,
      };
    });
  }

  /** how much of each training video this partner has watched, and the share each required video needs */
  async getTrainingProgress(partner: PartnerPrincipal) {
    const res = await this.db.tx((tx) =>
      tx.query<{ video_id: string; watched_pct: number }>(
        `SELECT video_id, watched_pct FROM partner_training_progress WHERE partner_id = $1`,
        [partner.id],
      ),
    );
    const watched: Record<string, number> = {};
    for (const r of res.rows) watched[r.video_id] = Number(r.watched_pct);
    return { requiredPct: TRAINING_WATCH_PCT, watched };
  }

  /** records the share of a training video watched; it only ever goes up */
  async recordTrainingProgress(
    partner: PartnerPrincipal,
    input: { videoId: string; watchedPct: number },
  ) {
    if (!TRAINING_VIDEO_IDS.includes(input.videoId)) {
      throw new DomainError('NOT_FOUND', 404, 'That video is not part of the training.');
    }
    const pct = Math.max(0, Math.min(100, Math.floor(input.watchedPct)));
    const res = await this.db.tx((tx) =>
      tx.query<{ watched_pct: number }>(
        `INSERT INTO partner_training_progress (partner_id, video_id, watched_pct)
       VALUES ($1, $2, $3)
       ON CONFLICT (partner_id, video_id) DO UPDATE
         SET watched_pct = GREATEST(partner_training_progress.watched_pct, EXCLUDED.watched_pct),
             updated_at = CASE WHEN EXCLUDED.watched_pct > partner_training_progress.watched_pct
                               THEN now() ELSE partner_training_progress.updated_at END
       RETURNING watched_pct`,
        [partner.id, input.videoId, pct],
      ),
    );
    return { videoId: input.videoId, watchedPct: Number(res.rows[0]!.watched_pct) };
  }

  async completeTraining(partner: PartnerPrincipal) {
    return this.db.tx(async (tx) => {
      if (!partner.trainingCompletedAt) {
        // every topic's required video watched far enough; a partner who finished before this rule keeps it
        const seen = await tx.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM partner_training_progress
            WHERE partner_id = $1 AND video_id = ANY($2::text[]) AND watched_pct >= $3`,
          [partner.id, REQUIRED_TRAINING_VIDEO_IDS, TRAINING_WATCH_PCT],
        );
        if (Number(seen.rows[0]?.n ?? 0) < REQUIRED_TRAINING_VIDEO_IDS.length) {
          throw new DomainError(
            'TRAINING_INCOMPLETE',
            409,
            `Watch at least ${TRAINING_WATCH_PCT}% of the video for each of the ${REQUIRED_TRAINING_VIDEO_IDS.length} topics first.`,
          );
        }
      }
      const canActivate = partner.kycStatus === 'approved' && Boolean(partner.agreementSignedAt);
      const nextStage =
        partner.onboardingStage === 'active' || canActivate ? 'active' : partner.onboardingStage;
      const activateNow = nextStage === 'active' && !partner.activatedAt;
      await tx.query(
        `UPDATE platform_agents
            SET training_completed_at = COALESCE(training_completed_at, now()),
                onboarding_stage = $2,
                activated_at = CASE WHEN $3 THEN now() ELSE activated_at END,
                updated_at = now()
          WHERE id = $1`,
        [partner.id, nextStage, activateNow],
      );
      if (activateNow) {
        await tx.query(
          `INSERT INTO partner_alerts (partner_id, kind, title, body)
           VALUES ($1, 'training', 'Partner account activated!', $2)`,
          [
            partner.id,
            `Your unique customer referral code (${partner.referralCode}) and partner recruitment code (${partner.partnerReferralCode ?? ''}) are now active.`,
          ],
        );
      }
      return { onboardingStage: nextStage, activated: activateNow };
    });
  }

  async getReferralTools(partner: PartnerPrincipal) {
    const isActive = partner.onboardingStage === 'active';
    const appBase = this.env.APP_BASE_URL.replace(/\/$/, '');
    const partnerBase = this.env.PARTNER_BASE_URL.replace(/\/$/, '');

    return this.db.tx(async (tx) => {
      // Partners see only necessary customer status, plan and renewal information — NEVER private financial records.
      const customers = (
        await tx.query<{
          tenant_id: string;
          company_name: string;
          registered_at: string;
          plan_name: string | null;
          subscription_status: string | null;
          current_period_end: string | null;
        }>(
          `SELECT t.id AS tenant_id,
                  t.name AS company_name,
                  t.created_at::text AS registered_at,
                  p.name AS plan_name,
                  s.status AS subscription_status,
                  s.current_period_end::text
             FROM tenants t
             LEFT JOIN subscriptions s ON s.tenant_id = t.id
             LEFT JOIN plan_versions pv ON pv.id = s.plan_version_id
             LEFT JOIN plans p ON p.id = pv.plan_id -- the name is the plan's; a version only holds its prices
            WHERE UPPER(COALESCE(t.referral_code, '')) = UPPER($1)
            ORDER BY t.created_at DESC
            LIMIT 100`,
          [partner.referralCode],
        )
      ).rows;

      return {
        activated: isActive,
        customerCode: isActive ? partner.referralCode : null,
        customerLink: isActive
          ? `${appBase}/signup?ref=${encodeURIComponent(partner.referralCode)}`
          : null,
        partnerCode: isActive ? partner.partnerReferralCode : null,
        partnerLink:
          isActive && partner.partnerReferralCode
            ? `${partnerBase}/apply?ref=${encodeURIComponent(partner.partnerReferralCode)}`
            : null,
        attributionHistory: customers,
      };
    });
  }

  // ---- Pipeline / Prospects ----

  async listProspects(partner: PartnerPrincipal) {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, business_name, contact_name, contact_email, contact_phone,
                stage, tenant_id, next_action, next_action_date::text, notes,
                created_at::text, updated_at::text
           FROM partner_prospects
          WHERE partner_id = $1
          ORDER BY updated_at DESC`,
        [partner.id],
      );
      return { prospects: rows };
    });
  }

  async createProspect(
    partner: PartnerPrincipal,
    input: {
      businessName: string;
      contactName?: string;
      contactEmail?: string;
      contactPhone?: string;
      stage?: string;
      nextAction?: string;
      nextActionDate?: string;
      notes?: string;
    },
  ) {
    return this.db.tx(async (tx) => {
      const id = randomUUID();
      await tx.query(
        `INSERT INTO partner_prospects (
           id, partner_id, business_name, contact_name, contact_email, contact_phone,
           stage, next_action, next_action_date, notes
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          id,
          partner.id,
          input.businessName.trim(),
          input.contactName?.trim() || null,
          input.contactEmail?.trim() || null,
          input.contactPhone?.trim() || null,
          input.stage ?? 'prospect',
          input.nextAction?.trim() || null,
          input.nextActionDate || null,
          input.notes?.trim() || null,
        ],
      );
      await tx.query(
        `UPDATE platform_agents SET last_meaningful_activity_at = now(), updated_at = now() WHERE id = $1`,
        [partner.id],
      );
      return { id };
    });
  }

  async updateProspect(
    partner: PartnerPrincipal,
    prospectId: string,
    input: {
      businessName?: string;
      contactName?: string | null;
      contactEmail?: string | null;
      contactPhone?: string | null;
      stage?: string;
      nextAction?: string | null;
      nextActionDate?: string | null;
      notes?: string | null;
    },
  ) {
    return this.db.tx(async (tx) => {
      const res = await tx.query(
        `UPDATE partner_prospects
            SET business_name = COALESCE($3, business_name),
                contact_name = CASE WHEN $4::boolean THEN $5 ELSE contact_name END,
                contact_email = CASE WHEN $6::boolean THEN $7 ELSE contact_email END,
                contact_phone = CASE WHEN $8::boolean THEN $9 ELSE contact_phone END,
                stage = COALESCE($10, stage),
                next_action = CASE WHEN $11::boolean THEN $12 ELSE next_action END,
                next_action_date = CASE WHEN $13::boolean THEN $14::date ELSE next_action_date END,
                notes = CASE WHEN $15::boolean THEN $16 ELSE notes END,
                updated_at = now()
          WHERE id = $1 AND partner_id = $2
          RETURNING id`,
        [
          prospectId,
          partner.id,
          input.businessName?.trim() || null,
          input.contactName !== undefined,
          input.contactName?.trim() || null,
          input.contactEmail !== undefined,
          input.contactEmail?.trim() || null,
          input.contactPhone !== undefined,
          input.contactPhone?.trim() || null,
          input.stage ?? null,
          input.nextAction !== undefined,
          input.nextAction?.trim() || null,
          input.nextActionDate !== undefined,
          input.nextActionDate || null,
          input.notes !== undefined,
          input.notes?.trim() || null,
        ],
      );
      if (res.rows.length === 0) throw new DomainError('NOT_FOUND', 404, 'Prospect not found.');
      await tx.query(
        `UPDATE platform_agents SET last_meaningful_activity_at = now(), updated_at = now() WHERE id = $1`,
        [partner.id],
      );
      return { ok: true };
    });
  }

  async deleteProspect(partner: PartnerPrincipal, prospectId: string) {
    return this.db.tx(async (tx) => {
      const res = await tx.query(
        `DELETE FROM partner_prospects WHERE id = $1 AND partner_id = $2 RETURNING id`,
        [prospectId, partner.id],
      );
      if (res.rows.length === 0) throw new DomainError('NOT_FOUND', 404, 'Prospect not found.');
      return { ok: true };
    });
  }

  // ---- Network (L2 recruits: permitted aggregated data only) ----

  async getNetwork(partner: PartnerPrincipal) {
    return this.db.tx(async (tx) => {
      const recruits = (
        await tx.query<{
          id: string;
          name: string;
          category: string;
          tier: string;
          onboarding_stage: string;
          joined_at: string;
          active_customers: number;
          l2_override_earned_kobo: string;
        }>(
          `SELECT a.id, a.name, a.category, a.tier, a.onboarding_stage,
                  a.created_at::text AS joined_at,
                  (SELECT COUNT(DISTINCT t.id)::int
                     FROM tenants t
                     JOIN subscriptions s ON s.tenant_id = t.id
                    WHERE UPPER(COALESCE(t.referral_code,'')) = UPPER(a.referral_code)
                      AND s.status = 'active') AS active_customers,
                  COALESCE((SELECT SUM(l.amount_kobo)
                              FROM partner_commission_ledger l
                             WHERE l.partner_id = $1
                               AND l.source_partner_id = a.id
                               AND l.entry_type IN ('accrual', 'reversal')), 0)::text AS l2_override_earned_kobo
             FROM platform_agents a
            WHERE a.recruited_by_partner_id = $1
            ORDER BY a.created_at DESC`,
          [partner.id],
        )
      ).rows;

      return { recruits };
    });
  }

  // ---- Commission Ledger & Withdrawals ----

  async listLedger(partner: PartnerPrincipal, limit = 50, offset = 0) {
    return this.db.tx(async (tx) => {
      const balances = await this.commissions.getBalances(tx, partner.id);
      const { rows } = await tx.query(
        `SELECT l.id, l.entry_type, l.bucket, l.amount_kobo::text, l.level,
                l.reference, l.actor_type, l.notes, l.created_at::text,
                t.name AS company_name,
                sp.name AS source_partner_name
           FROM partner_commission_ledger l
           LEFT JOIN tenants t ON t.id = l.tenant_id
           LEFT JOIN platform_agents sp ON sp.id = l.source_partner_id
          WHERE l.partner_id = $1
          ORDER BY l.created_at DESC
          LIMIT $2 OFFSET $3`,
        [partner.id, limit, offset],
      );
      const payouts = (
        await tx.query(
          `SELECT id, amount_kobo::text, bank_reference, status, notes, failure_reason,
                  approved_at::text, paid_at::text, created_at::text
             FROM agent_payouts
            WHERE agent_id = $1
            ORDER BY created_at DESC
            LIMIT 50`,
          [partner.id],
        )
      ).rows;
      return { balances, entries: rows, payouts };
    });
  }

  async requestWithdrawal(
    partner: PartnerPrincipal,
    input: { amountKobo: bigint; notes?: string },
  ) {
    if (partner.onboardingStage !== 'active' || partner.kycStatus !== 'approved') {
      throw new DomainError(
        'KYC_REQUIRED',
        403,
        'Your partner KYC and onboarding must be approved before requesting withdrawals.',
      );
    }
    if (!partner.bankName || !partner.bankAccountNo || !partner.bankAccountName) {
      throw new DomainError(
        'BANK_REQUIRED',
        400,
        'Add your payout bank account details in KYC & Profile before requesting a withdrawal.',
      );
    }
    if (input.amountKobo <= 0n) {
      throw new DomainError('INVALID_AMOUNT', 400, 'Withdrawal amount must be greater than zero.');
    }

    return this.db.tx(async (tx) => {
      // Lock partner row so simultaneous withdrawals cannot exceed available funds
      await tx.query(`SELECT id FROM platform_agents WHERE id = $1 FOR UPDATE`, [partner.id]);

      const balances = await this.commissions.getBalances(tx, partner.id);
      const available = BigInt(balances.availableKobo);
      if (input.amountKobo > available) {
        throw new DomainError(
          'INSUFFICIENT_BALANCE',
          409,
          'Withdrawal amount exceeds your available approved commission balance.',
        );
      }

      const payoutId = randomUUID();
      await tx.query(
        `INSERT INTO agent_payouts (
           id, agent_id, amount_kobo, status, notes, requested_by_partner
         ) VALUES ($1, $2, $3, 'pending', $4, true)`,
        [payoutId, partner.id, input.amountKobo.toString(), input.notes?.trim() || null],
      );

      const ref = `RSV-${payoutId.slice(0, 8).toUpperCase()}`;
      // Immediately reserve funds in append-only ledger: debit available, credit reserved
      await tx.query(
        `INSERT INTO partner_commission_ledger (
           partner_id, entry_type, bucket, amount_kobo, payout_id, reference, actor_type, actor_id, notes
         ) VALUES
           ($1, 'reservation', 'available', $2, $3, $4, 'partner', $1, $5),
           ($1, 'reservation', 'reserved',  $6, $3, $4, 'partner', $1, $5)`,
        [
          partner.id,
          `-${input.amountKobo.toString()}`,
          payoutId,
          ref,
          input.notes?.trim() || 'Partner withdrawal request reservation',
          input.amountKobo.toString(),
        ],
      );

      return { id: payoutId, status: 'pending', reference: ref };
    });
  }

  // ---- Attribution Disputes ----

  async listDisputes(partner: PartnerPrincipal) {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT d.id, d.tenant_id, t.name AS company_name, d.current_referral_code,
                d.reason, d.status, d.resolution_notes, d.reviewed_at::text, d.created_at::text
           FROM partner_attribution_disputes d
           JOIN tenants t ON t.id = d.tenant_id
          WHERE d.requesting_partner_id = $1
          ORDER BY d.created_at DESC`,
        [partner.id],
      );
      return { disputes: rows };
    });
  }

  async createDispute(
    partner: PartnerPrincipal,
    input: { companyEmailOrId: string; reason: string },
  ) {
    return this.db.tx(async (tx) => {
      const q = input.companyEmailOrId.trim();
      const tRes = await tx.query<{ id: string; referral_code: string | null }>(
        `SELECT t.id, t.referral_code
           FROM tenants t
          WHERE t.id::text = $1 OR LOWER(t.name) = LOWER($1)
          LIMIT 1`,
        [q],
      );
      const tenant = tRes.rows[0];
      if (!tenant) {
        throw new DomainError(
          'NOT_FOUND',
          404,
          'Could not find a registered business matching that name or ID.',
        );
      }
      const id = randomUUID();
      await tx.query(
        `INSERT INTO partner_attribution_disputes (
           id, tenant_id, requesting_partner_id, current_referral_code, reason
         ) VALUES ($1, $2, $3, $4, $5)`,
        [id, tenant.id, partner.id, tenant.referral_code, input.reason.trim()],
      );
      return { id, status: 'open' };
    });
  }

  // ---- Support Tickets & Alerts ----

  async listTicketsAndAlerts(partner: PartnerPrincipal) {
    return this.db.tx(async (tx) => {
      const tickets = (
        await tx.query(
          `SELECT id, subject, category, message, status, priority, admin_reply,
                  created_at::text, updated_at::text
             FROM partner_tickets
            WHERE partner_id = $1
            ORDER BY created_at DESC`,
          [partner.id],
        )
      ).rows;
      const alerts = (
        await tx.query(
          `SELECT id, kind, title, body, read_at::text, created_at::text
             FROM partner_alerts
            WHERE partner_id = $1 OR partner_id IS NULL
            ORDER BY created_at DESC
            LIMIT 50`,
          [partner.id],
        )
      ).rows;
      return { tickets, alerts };
    });
  }

  async createTicket(
    partner: PartnerPrincipal,
    input: { subject: string; category: string; message: string; priority?: string },
  ) {
    return this.db.tx(async (tx) => {
      const id = randomUUID();
      await tx.query(
        `INSERT INTO partner_tickets (id, partner_id, subject, category, message, priority)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          id,
          partner.id,
          input.subject.trim(),
          input.category,
          input.message.trim(),
          input.priority ?? 'normal',
        ],
      );
      return { id, status: 'open' };
    });
  }

  async markAlertRead(partner: PartnerPrincipal, alertId: string) {
    return this.db.tx(async (tx) => {
      await tx.query(
        `UPDATE partner_alerts SET read_at = now() WHERE id = $1 AND partner_id = $2`,
        [alertId, partner.id],
      );
      return { ok: true };
    });
  }
}
