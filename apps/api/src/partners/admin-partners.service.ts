import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DomainError } from '../common/domain-error.js';
import { PlatformAuditService } from '../platform/admin/platform-audit.service.js';
import type { StaffProfile } from '../platform/admin/platform-auth.service.js';
import { PlatformDbService, type PTx } from '../platform/admin/platform-db.service.js';
import { PartnerCommissionService } from './partner-commission.service.js';

@Injectable()
export class AdminPartnersService {
  constructor(
    @Inject(PlatformDbService) private readonly db: PlatformDbService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
    @Inject(PartnerCommissionService) private readonly commissions: PartnerCommissionService,
  ) {}

  async overview() {
    return this.db.tx(async (tx) => {
      const kpis = (
        await tx.query<{
          total_partners: number;
          active_partners: number;
          pending_kyc: number;
          open_disputes: number;
          open_tickets: number;
          pending_payouts: number;
          pending_liability_kobo: string;
          available_liability_kobo: string;
          paid_total_kobo: string;
        }>(
          `SELECT
             (SELECT COUNT(*)::int FROM platform_agents WHERE archived_at IS NULL) AS total_partners,
             (SELECT COUNT(*)::int FROM platform_agents WHERE archived_at IS NULL AND status = 'active' AND onboarding_stage = 'active') AS active_partners,
             (SELECT COUNT(*)::int FROM platform_agents WHERE archived_at IS NULL AND kyc_status = 'submitted') AS pending_kyc,
             (SELECT COUNT(*)::int FROM partner_attribution_disputes WHERE status = 'open') AS open_disputes,
             (SELECT COUNT(*)::int FROM partner_tickets WHERE status IN ('open', 'in_progress')) AS open_tickets,
             (SELECT COUNT(*)::int FROM agent_payouts WHERE status IN ('pending', 'approved')) AS pending_payouts,
             COALESCE((SELECT SUM(amount_kobo) FROM partner_commission_ledger WHERE bucket = 'pending'), 0)::text AS pending_liability_kobo,
             COALESCE((SELECT SUM(amount_kobo) FROM partner_commission_ledger WHERE bucket = 'available'), 0)::text AS available_liability_kobo,
             COALESCE((SELECT SUM(amount_kobo) FROM partner_commission_ledger WHERE bucket = 'paid'), 0)::text AS paid_total_kobo`,
        )
      ).rows[0];
      return { kpis };
    });
  }

  /**
   * The best performing partners in each category staff have set up, ranked by commission earned,
   * then paying customers, then companies referred. Earned is accruals less reversals in the commission ledger.
   */
  async leaderboard(limit = 10) {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        category: string;
        rank: number;
        id: string;
        name: string;
        organization_name: string | null;
        tier: string;
        referral_code: string;
        referred_companies: number;
        paying_customers: number;
        recruited_partners: number;
        earned_kobo: string;
      }>(
        `WITH stats AS (
           SELECT a.id, a.name, a.organization_name, a.tier, a.category, a.referral_code,
                  (SELECT COUNT(DISTINCT t.id)::int FROM tenants t
                    WHERE UPPER(COALESCE(t.referral_code,'')) = UPPER(a.referral_code)) AS referred_companies,
                  (SELECT COUNT(DISTINCT t.id)::int FROM tenants t
                     JOIN subscriptions s ON s.tenant_id = t.id
                    WHERE UPPER(COALESCE(t.referral_code,'')) = UPPER(a.referral_code)
                      AND s.status = 'active') AS paying_customers,
                  -- level 2: partners who joined with this partner's recruitment code (removed ones left out)
                  (SELECT COUNT(*)::int FROM platform_agents r
                    WHERE r.recruited_by_partner_id = a.id AND r.archived_at IS NULL) AS recruited_partners,
                  COALESCE((SELECT SUM(l.amount_kobo) FROM partner_commission_ledger l
                             WHERE l.partner_id = a.id AND l.entry_type IN ('accrual', 'reversal')), 0) AS earned
             FROM platform_agents a
            WHERE a.status = 'active' AND a.archived_at IS NULL
         ), ranked AS (
           SELECT stats.*,
                  ROW_NUMBER() OVER (PARTITION BY category
                                     ORDER BY earned DESC, paying_customers DESC, referred_companies DESC, name)::int AS rank
             FROM stats
         )
         SELECT category, rank, id, name, organization_name, tier, referral_code,
                referred_companies, paying_customers, recruited_partners, earned::text AS earned_kobo
           FROM ranked
          WHERE rank <= $1
          ORDER BY category, rank`,
        [limit],
      );
      // every category gets a list, even an empty one, so the console can show each heading
      const cats = await tx.query<{ key: string }>(
        `SELECT key FROM partner_categories ORDER BY is_active DESC, label`,
      );
      return Object.fromEntries(
        cats.rows.map((c) => [c.key, rows.filter((r) => r.category === c.key)]),
      ) as Record<string, typeof rows>;
    });
  }

  async listPartners(filters?: { stage?: string; kycStatus?: string; category?: string }) {
    return this.db.tx(async (tx) => {
      const conds: string[] = ['a.archived_at IS NULL'];
      const params: unknown[] = [];
      if (filters?.stage) {
        params.push(filters.stage);
        conds.push(`a.onboarding_stage = $${params.length}`);
      }
      if (filters?.kycStatus) {
        params.push(filters.kycStatus);
        conds.push(`a.kyc_status = $${params.length}`);
      }
      if (filters?.category) {
        params.push(filters.category);
        conds.push(`a.category = $${params.length}`);
      }
      const where = `WHERE ${conds.join(' AND ')}`;
      const { rows } = await tx.query<{
        id: string;
        name: string;
        email: string;
        phone: string | null;
        category: string;
        organization_name: string | null;
        location_state: string | null;
        location_city: string | null;
        referral_code: string;
        partner_referral_code: string | null;
        code_locked: boolean;
        commission_bps: number;
        status: string;
        onboarding_stage: string;
        lifecycle_status: string;
        tier: string;
        is_certified: boolean;
        kyc_status: string;
        kyc_id_type: string | null;
        kyc_id_number: string | null;
        kyc_cac_number: string | null;
        kyc_notes: string | null;
        bank_name: string | null;
        bank_account_no: string | null;
        bank_account_name: string | null;
        bank_verified: boolean;
        agreement_version: string | null;
        agreement_signed_at: string | null;
        training_completed_at: string | null;
        activated_at: string | null;
        created_at: string;
        referred_tenants: number;
        active_paying_tenants: number;
        direct_recruits: number;
      }>(
        `SELECT a.id, a.name, a.email, a.phone, a.category, a.organization_name,
                a.location_state, a.location_city, a.referral_code, a.partner_referral_code,
                a.code_locked, a.commission_bps, a.status, a.onboarding_stage,
                a.lifecycle_status, a.tier, a.is_certified, a.kyc_status,
                a.kyc_id_type, a.kyc_id_number, a.kyc_cac_number, a.kyc_notes,
                a.bank_name, a.bank_account_no, a.bank_account_name, a.bank_verified,
                a.agreement_version, a.agreement_signed_at::text, a.training_completed_at::text,
                a.activated_at::text, a.created_at::text,
                (SELECT COUNT(DISTINCT t.id)::int FROM tenants t
                  WHERE UPPER(COALESCE(t.referral_code,'')) = UPPER(a.referral_code)) AS referred_tenants,
                (SELECT COUNT(DISTINCT t.id)::int FROM tenants t
                  JOIN subscriptions s ON s.tenant_id = t.id
                  WHERE UPPER(COALESCE(t.referral_code,'')) = UPPER(a.referral_code)
                    AND s.status = 'active') AS active_paying_tenants,
                (SELECT COUNT(*)::int FROM platform_agents r
                  WHERE r.recruited_by_partner_id = a.id) AS direct_recruits
           FROM platform_agents a
           ${where}
          ORDER BY a.created_at DESC`,
        params,
      );

      const partners = await Promise.all(
        rows.map(async (r) => ({
          ...r,
          balances: await this.commissions.getBalances(tx, r.id),
        })),
      );
      return { partners };
    });
  }

  async reviewKyc(
    staff: StaffProfile,
    partnerId: string,
    input: {
      decision: 'approved' | 'correction_requested' | 'rejected';
      notes?: string;
      verifyBank?: boolean;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const cur = (
        await tx.query<{
          id: string;
          name: string;
          agreement_signed_at: string | null;
          training_completed_at: string | null;
          onboarding_stage: string;
        }>(
          `SELECT id, name, agreement_signed_at::text, training_completed_at::text, onboarding_stage
             FROM platform_agents
            WHERE id = $1
            FOR UPDATE`,
          [partnerId],
        )
      ).rows[0];
      if (!cur) throw new DomainError('NOT_FOUND', 404, 'Partner not found.');

      let nextStage = cur.onboarding_stage;
      let activateNow = false;
      if (input.decision === 'approved') {
        if (cur.agreement_signed_at && cur.training_completed_at) {
          nextStage = 'active';
          activateNow = true;
        } else if (cur.agreement_signed_at) {
          nextStage = 'training_pending';
        } else {
          nextStage = 'agreement_pending';
        }
      } else if (input.decision === 'rejected') {
        nextStage = 'rejected';
      } else {
        nextStage = 'kyc_review';
      }

      await tx.query(
        `UPDATE platform_agents
            SET kyc_status = $2,
                kyc_notes = $3,
                kyc_reviewed_by = $4,
                kyc_reviewed_at = now(),
                bank_verified = COALESCE($5, bank_verified),
                onboarding_stage = $6,
                activated_at = CASE WHEN $7 THEN COALESCE(activated_at, now()) ELSE activated_at END,
                updated_at = now()
          WHERE id = $1`,
        [
          partnerId,
          input.decision,
          input.notes?.trim() || null,
          staff.id,
          input.verifyBank ?? (input.decision === 'approved' ? true : null),
          nextStage,
          activateNow,
        ],
      );

      const alertBody =
        input.decision === 'approved'
          ? 'Your KYC verification has been approved. Complete any remaining agreement or training steps to activate your referral codes.'
          : input.decision === 'correction_requested'
            ? `Action required on your KYC submission: ${input.notes?.trim() || 'Please review and resubmit your details.'}`
            : `Your KYC application could not be approved: ${input.notes?.trim() || 'Contact Partner Support for details.'}`;

      await tx.query(
        `INSERT INTO partner_alerts (partner_id, kind, title, body, created_by)
         VALUES ($1, 'kyc', $2, $3, $4)`,
        [partnerId, `KYC ${input.decision.replace('_', ' ')}`, alertBody, staff.id],
      );

      await this.audit.record(tx, staff, {
        action: 'partner.kyc_reviewed',
        entityType: 'platform_agent',
        entityId: partnerId,
        summary: `Marked partner ${cur.name} KYC as ${input.decision}${input.notes ? `: ${input.notes.trim()}` : ''}`,
        ip,
      });

      return { kycStatus: input.decision, onboardingStage: nextStage };
    });
  }

  async updatePartnerControl(
    staff: StaffProfile,
    partnerId: string,
    input: {
      category?: string;
      lifecycleStatus?:
        | 'active'
        | 'underperforming'
        | 'inactive_30d'
        | 'dormant_60d'
        | 'suspended'
        | 'terminated';
      isCertified?: boolean;
      activate?: boolean;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const cur = (
        await tx.query<{ id: string; name: string }>(
          `SELECT id, name FROM platform_agents WHERE id = $1 AND archived_at IS NULL FOR UPDATE`,
          [partnerId],
        )
      ).rows[0];
      if (!cur) throw new DomainError('NOT_FOUND', 404, 'Partner not found.');
      if (input.category) await this.assertCategory(tx, input.category, true);

      const statusFromLifecycle =
        input.lifecycleStatus === 'suspended' || input.lifecycleStatus === 'terminated'
          ? 'suspended'
          : input.lifecycleStatus
            ? 'active'
            : null;

      await tx.query(
        `UPDATE platform_agents
            SET category = COALESCE($2, category),
                lifecycle_status = COALESCE($3, lifecycle_status),
                status = COALESCE($4, status),
                is_certified = COALESCE($5, is_certified),
                certified_at = CASE WHEN $5 = true THEN COALESCE(certified_at, now()) ELSE certified_at END,
                onboarding_stage = CASE WHEN $6 = true THEN 'active' ELSE onboarding_stage END,
                activated_at = CASE WHEN $6 = true THEN COALESCE(activated_at, now()) ELSE activated_at END,
                updated_at = now()
          WHERE id = $1`,
        [
          partnerId,
          input.category ?? null,
          input.lifecycleStatus ?? null,
          statusFromLifecycle,
          input.isCertified ?? null,
          input.activate ?? false,
        ],
      );

      // a suspended or terminated partner is signed out everywhere, not just refused next request
      if (statusFromLifecycle === 'suspended') await this.revokeSessions(tx, partnerId);

      await this.audit.record(tx, staff, {
        action: 'partner.updated',
        entityType: 'platform_agent',
        entityId: partnerId,
        summary: `Updated partner ${cur.name} controls (${JSON.stringify(input)})`,
        ip,
      });

      return { ok: true };
    });
  }

  // ---- Partner categories ----

  /** Throws unless the category exists (and, for assigning one, is still in use). */
  private async assertCategory(tx: PTx, key: string, mustBeActive: boolean) {
    const row = (
      await tx.query<{ is_active: boolean }>(
        `SELECT is_active FROM partner_categories WHERE key = $1`,
        [key],
      )
    ).rows[0];
    if (!row)
      throw new DomainError('VALIDATION_ERROR', 400, 'That partner category does not exist.');
    if (mustBeActive && !row.is_active) {
      throw new DomainError('VALIDATION_ERROR', 400, 'That partner category has been retired.');
    }
  }

  async listCategories() {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        key: string;
        label: string;
        description: string | null;
        is_active: boolean;
        partner_count: number;
      }>(
        `SELECT c.key, c.label, c.description, c.is_active,
                (SELECT COUNT(*)::int FROM platform_agents a
                  WHERE a.category = c.key AND a.archived_at IS NULL) AS partner_count
           FROM partner_categories c
          ORDER BY c.is_active DESC, c.created_at, c.label`,
      );
      return {
        categories: rows.map((r) => ({
          key: r.key,
          label: r.label,
          description: r.description,
          isActive: r.is_active,
          partnerCount: r.partner_count,
        })),
      };
    });
  }

  async createCategory(
    staff: StaffProfile,
    input: { label: string; description?: string },
    ip?: string,
  ) {
    const label = input.label.trim();
    const key = categoryKey(label);
    if (key.length < 2 || key === 'all') {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        'Give the category a name of at least two letters.',
      );
    }
    return this.db.tx(async (tx) => {
      const clash = await tx.query(
        `SELECT 1 FROM partner_categories WHERE key = $1 OR lower(btrim(label)) = lower($2)`,
        [key, label],
      );
      if (clash.rowCount) {
        throw new DomainError('CONFLICT', 409, `There is already a "${label}" category.`);
      }
      await tx.query(
        `INSERT INTO partner_categories (key, label, description, created_by) VALUES ($1, $2, $3, $4)`,
        [key, label, input.description?.trim() || null, staff.id],
      );
      await this.audit.record(tx, staff, {
        action: 'partner.category_created',
        entityType: 'partner_category',
        entityId: key,
        summary: `Added partner category "${label}"`,
        ip,
      });
      return { key, label };
    });
  }

  /** Renames a category, or retires / restores it. Retired categories cannot be given to partners. */
  async updateCategory(
    staff: StaffProfile,
    key: string,
    input: { label?: string; description?: string | null; isActive?: boolean },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const cur = (
        await tx.query<{ label: string }>(
          `SELECT label FROM partner_categories WHERE key = $1 FOR UPDATE`,
          [key],
        )
      ).rows[0];
      if (!cur) throw new DomainError('NOT_FOUND', 404, 'Partner category not found.');
      const label = input.label?.trim();
      if (label) {
        const clash = await tx.query(
          `SELECT 1 FROM partner_categories WHERE key <> $1 AND lower(btrim(label)) = lower($2)`,
          [key, label],
        );
        if (clash.rowCount) {
          throw new DomainError('CONFLICT', 409, `There is already a "${label}" category.`);
        }
      }
      await tx.query(
        `UPDATE partner_categories
            SET label = COALESCE($2, label),
                description = CASE WHEN $3::boolean THEN $4 ELSE description END,
                is_active = COALESCE($5, is_active),
                updated_at = now()
          WHERE key = $1`,
        [
          key,
          label || null,
          input.description !== undefined,
          input.description?.trim() || null,
          input.isActive ?? null,
        ],
      );
      const what =
        input.isActive === false ? 'Retired' : input.isActive === true ? 'Restored' : 'Updated';
      await this.audit.record(tx, staff, {
        action: 'partner.category_updated',
        entityType: 'partner_category',
        entityId: key,
        summary: `${what} partner category "${label || cur.label}"`,
        ip,
      });
      return { ok: true };
    });
  }

  // ---- Removing partners ----

  private async revokeSessions(tx: PTx, partnerId: string) {
    await tx.query(
      `UPDATE partner_sessions SET revoked_at = now() WHERE partner_id = $1 AND revoked_at IS NULL`,
      [partnerId],
    );
  }

  /**
   * Removes a partner. One with no commissions, payouts, recruits or referred businesses is deleted
   * outright. Otherwise the money trail must survive, so the partner is archived instead: hidden
   * from the console, signed out, unable to sign in, and earning no further commission.
   */
  async removePartner(staff: StaffProfile, partnerId: string, reason: string, ip?: string) {
    return this.db.tx(async (tx) => {
      const cur = (
        await tx.query<{ name: string; referral_code: string }>(
          `SELECT name, referral_code FROM platform_agents
            WHERE id = $1 AND archived_at IS NULL FOR UPDATE`,
          [partnerId],
        )
      ).rows[0];
      if (!cur) throw new DomainError('NOT_FOUND', 404, 'Partner not found.');

      const history = (
        await tx.query<{ has: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM agent_commissions WHERE agent_id = $1 OR source_partner_id = $1)
               OR EXISTS (SELECT 1 FROM partner_commission_ledger WHERE partner_id = $1 OR source_partner_id = $1)
               OR EXISTS (SELECT 1 FROM agent_payouts WHERE agent_id = $1)
               OR EXISTS (SELECT 1 FROM platform_agents WHERE recruited_by_partner_id = $1)
               OR EXISTS (SELECT 1 FROM tenants WHERE UPPER(COALESCE(referral_code, '')) = UPPER($2))
               AS has`,
          [partnerId, cur.referral_code],
        )
      ).rows[0]!.has;

      let outcome: 'deleted' | 'archived';
      if (history) {
        await tx.query(
          `UPDATE platform_agents
              SET archived_at = now(), archived_by = $2, status = 'suspended',
                  lifecycle_status = 'terminated', updated_at = now()
            WHERE id = $1`,
          [partnerId, staff.id],
        );
        await this.revokeSessions(tx, partnerId);
        outcome = 'archived';
      } else {
        // sessions, prospects, tickets, alerts and disputes go with the partner
        await tx.query(`DELETE FROM platform_agents WHERE id = $1`, [partnerId]);
        outcome = 'deleted';
      }

      await this.audit.record(tx, staff, {
        action: outcome === 'deleted' ? 'partner.deleted' : 'partner.archived',
        entityType: 'platform_agent',
        entityId: partnerId,
        summary: `${outcome === 'deleted' ? 'Deleted' : 'Archived'} partner ${cur.name} (${cur.referral_code}): ${reason}`,
        ip,
      });
      return { outcome };
    });
  }

  // ---- Versioned Commission Rates ----

  async listRates() {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        // in_use: commission has already been worked out with it, so it is part of the record and stays as it is.
        // in_force: the version a new commission in its category would use now; scheduled: one that starts later.
        `SELECT r.id, r.version, r.category, r.l1_year1_bps, r.l1_later_bps,
                r.l2_year1_bps, r.l2_later_bps, r.l2_base, r.effective_from::text,
                r.notes, r.created_at::text, u.name AS approved_by_name,
                (EXISTS (SELECT 1 FROM partner_commission_ledger l WHERE l.rate_version_id = r.id)
                 OR EXISTS (SELECT 1 FROM agent_commissions c WHERE c.rate_version_id = r.id)) AS in_use,
                r.effective_from > now() AS scheduled,
                r.id = (SELECT x.id FROM partner_commission_rates x
                         WHERE x.category = r.category AND x.effective_from <= now()
                         ORDER BY x.effective_from DESC, x.version DESC LIMIT 1) AS in_force
           FROM partner_commission_rates r
           LEFT JOIN platform_users u ON u.id = r.approved_by
          ORDER BY r.effective_from DESC, r.version DESC`,
      );
      return { rates: rows };
    });
  }

  async createRateVersion(
    staff: StaffProfile,
    input: {
      category: string;
      l1Year1Bps: number;
      l1LaterBps: number;
      l2Year1Bps: number;
      l2LaterBps: number;
      l2Base: 'l1_commission' | 'subscription_revenue';
      effectiveFrom?: string;
      notes?: string;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      if (input.category !== 'all') await this.assertCategory(tx, input.category, false);
      const verRes = await tx.query<{ max_ver: number }>(
        `SELECT COALESCE(MAX(version), 0)::int AS max_ver FROM partner_commission_rates WHERE category = $1`,
        [input.category],
      );
      const nextVer = (verRes.rows[0]?.max_ver ?? 0) + 1;
      const id = randomUUID();
      await tx.query(
        `INSERT INTO partner_commission_rates (
           id, version, category, l1_year1_bps, l1_later_bps, l2_year1_bps, l2_later_bps,
           l2_base, effective_from, approved_by, notes
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9::timestamptz, now()),$10,$11)`,
        [
          id,
          nextVer,
          input.category,
          input.l1Year1Bps,
          input.l1LaterBps,
          input.l2Year1Bps,
          input.l2LaterBps,
          input.l2Base,
          input.effectiveFrom || null,
          staff.id,
          input.notes?.trim() || null,
        ],
      );

      await this.audit.record(tx, staff, {
        action: 'partner.rate_published',
        entityType: 'partner_commission_rate',
        entityId: id,
        summary: `Published partner commission rate v${nextVer} (${input.category}): L1 ${input.l1Year1Bps}/${input.l1LaterBps} bps, L2 ${input.l2Year1Bps}/${input.l2LaterBps} bps (${input.l2Base})`,
        ip,
      });

      return { id, version: nextVer };
    });
  }

  /**
   * Correct a rate version that no commission has been worked out with yet (one scheduled ahead, or one published by
   * mistake). A version already used stays exactly as it is: earned commission points at it, and changing it would
   * rewrite what partners were paid on. The row is locked first, so a commission cannot start using it mid-edit.
   */
  async updateRateVersion(
    staff: StaffProfile,
    id: string,
    input: {
      l1Year1Bps: number;
      l1LaterBps: number;
      l2Year1Bps: number;
      l2LaterBps: number;
      l2Base: 'l1_commission' | 'subscription_revenue';
      effectiveFrom?: string;
      notes?: string;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const cur = (
        await tx.query<{
          version: number;
          category: string;
          l1_year1_bps: number;
          l1_later_bps: number;
          l2_year1_bps: number;
          l2_later_bps: number;
          l2_base: string;
          effective_from: string;
        }>(
          `SELECT version, category, l1_year1_bps, l1_later_bps, l2_year1_bps, l2_later_bps, l2_base,
                  effective_from::text
             FROM partner_commission_rates WHERE id = $1 FOR UPDATE`,
          [id],
        )
      ).rows[0];
      if (!cur) throw new DomainError('NOT_FOUND', 404, 'Rate version not found.');
      const used = (
        await tx.query<{ used: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM partner_commission_ledger WHERE rate_version_id = $1)
               OR EXISTS (SELECT 1 FROM agent_commissions WHERE rate_version_id = $1) AS used`,
          [id],
        )
      ).rows[0]?.used;
      if (used)
        throw new DomainError(
          'RATE_IN_USE',
          409,
          `Commission has already been worked out with v${cur.version}, so it stays as it is. Publish a new version with the rates you want instead.`,
        );

      await tx.query(
        `UPDATE partner_commission_rates
            SET l1_year1_bps = $2, l1_later_bps = $3, l2_year1_bps = $4, l2_later_bps = $5, l2_base = $6,
                effective_from = COALESCE($7::timestamptz, effective_from),
                notes = $8, approved_by = $9
          WHERE id = $1`,
        [
          id,
          input.l1Year1Bps,
          input.l1LaterBps,
          input.l2Year1Bps,
          input.l2LaterBps,
          input.l2Base,
          input.effectiveFrom || null,
          input.notes?.trim() || null,
          staff.id,
        ],
      );

      const was = `L1 ${cur.l1_year1_bps}/${cur.l1_later_bps} bps, L2 ${cur.l2_year1_bps}/${cur.l2_later_bps} bps (${cur.l2_base})`;
      const now = `L1 ${input.l1Year1Bps}/${input.l1LaterBps} bps, L2 ${input.l2Year1Bps}/${input.l2LaterBps} bps (${input.l2Base})`;
      await this.audit.record(tx, staff, {
        action: 'partner.rate_edited',
        entityType: 'partner_commission_rate',
        entityId: id,
        summary: `Edited unused partner commission rate v${cur.version} (${cur.category}): ${was} → ${now}${
          input.effectiveFrom ? `, effective ${input.effectiveFrom}` : ''
        }`,
        ip,
      });
      return { id, version: cur.version };
    });
  }

  // ---- Monthly Settlement Batches (Pending -> Available with 2-person separation) ----

  async listSettlementBatches() {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT b.id, b.period_year, b.period_month, b.status, b.total_kobo::text,
                b.entry_count, b.initiated_by, ui.name AS initiated_by_name,
                b.approved_by, ua.name AS approved_by_name, b.approved_at::text,
                b.notes, b.created_at::text
           FROM partner_settlement_batches b
           LEFT JOIN platform_users ui ON ui.id = b.initiated_by
           LEFT JOIN platform_users ua ON ua.id = b.approved_by
          ORDER BY b.created_at DESC
          LIMIT 50`,
      );
      return { batches: rows };
    });
  }

  async draftSettlementBatch(
    staff: StaffProfile,
    input: { periodYear: number; periodMonth: number; notes?: string },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const pending = (
        await tx.query<{ id: string; commission_amount_kobo: string }>(
          `SELECT id, commission_amount_kobo::text
             FROM agent_commissions
            WHERE status = 'pending'
              AND settlement_batch_id IS NULL
              AND EXTRACT(YEAR FROM created_at) = $1
              AND EXTRACT(MONTH FROM created_at) = $2
            FOR UPDATE`,
          [input.periodYear, input.periodMonth],
        )
      ).rows;

      if (pending.length === 0) {
        throw new DomainError(
          'NO_PENDING_COMMISSIONS',
          400,
          'No unbatched pending commissions found for that period.',
        );
      }

      const totalKobo = pending.reduce((sum, r) => sum + BigInt(r.commission_amount_kobo), 0n);
      const batchId = randomUUID();
      await tx.query(
        `INSERT INTO partner_settlement_batches (
           id, period_year, period_month, status, total_kobo, entry_count, initiated_by, notes
         ) VALUES ($1,$2,$3,'draft',$4,$5,$6,$7)`,
        [
          batchId,
          input.periodYear,
          input.periodMonth,
          totalKobo.toString(),
          pending.length,
          staff.id,
          input.notes?.trim() || null,
        ],
      );

      await tx.query(
        `UPDATE agent_commissions
            SET settlement_batch_id = $1, updated_at = now()
          WHERE id = ANY($2::uuid[])`,
        [batchId, pending.map((p) => p.id)],
      );

      await this.audit.record(tx, staff, {
        action: 'partner.settlement_drafted',
        entityType: 'partner_settlement_batch',
        entityId: batchId,
        summary: `Drafted partner settlement batch ${input.periodYear}-${String(input.periodMonth).padStart(2, '0')} (${pending.length} entries, ${totalKobo.toString()} kobo).`,
        ip,
      });

      return { id: batchId, entryCount: pending.length, totalKobo: totalKobo.toString() };
    });
  }

  async approveSettlementBatch(staff: StaffProfile, batchId: string, ip?: string) {
    return this.db.tx(async (tx) => {
      const batch = (
        await tx.query<{
          id: string;
          period_year: number;
          period_month: number;
          status: string;
          initiated_by: string | null;
        }>(
          `SELECT id, period_year, period_month, status, initiated_by
             FROM partner_settlement_batches
            WHERE id = $1
            FOR UPDATE`,
          [batchId],
        )
      ).rows[0];
      if (!batch) throw new DomainError('NOT_FOUND', 404, 'Settlement batch not found.');
      if (batch.status !== 'draft') {
        throw new DomainError(
          'INVALID_STATE',
          409,
          'Only draft settlement batches can be approved.',
        );
      }
      if (batch.initiated_by && batch.initiated_by === staff.id && staff.role !== 'super_admin') {
        throw new DomainError(
          'SEPARATION_OF_DUTIES',
          403,
          'A different authorized reviewer must approve a settlement batch you initiated.',
        );
      }

      const items = (
        await tx.query<{
          id: string;
          agent_id: string;
          tenant_id: string;
          commission_amount_kobo: string;
          level: number;
        }>(
          `SELECT id, agent_id, tenant_id, commission_amount_kobo::text, level
             FROM agent_commissions
            WHERE settlement_batch_id = $1 AND status = 'pending'
            FOR UPDATE`,
          [batchId],
        )
      ).rows;

      const ref = `STL-${batch.period_year}${String(batch.period_month).padStart(2, '0')}-${batchId.slice(0, 6).toUpperCase()}`;
      for (const c of items) {
        await tx.query(
          `UPDATE agent_commissions SET status = 'approved', updated_at = now() WHERE id = $1`,
          [c.id],
        );
        // Append-only transfer from pending -> available
        await tx.query(
          `INSERT INTO partner_commission_ledger (
             partner_id, entry_type, bucket, amount_kobo, level, tenant_id, commission_id,
             settlement_batch_id, reference, actor_type, actor_id, notes
           ) VALUES
             ($1, 'settlement', 'pending',   $2, $3, $4, $5, $6, $7, 'staff', $8, $9),
             ($1, 'settlement', 'available', $10, $3, $4, $5, $6, $7, 'staff', $8, $9)`,
          [
            c.agent_id,
            `-${c.commission_amount_kobo}`,
            c.level,
            c.tenant_id,
            c.id,
            batchId,
            ref,
            staff.id,
            `Monthly settlement batch ${batch.period_year}-${String(batch.period_month).padStart(2, '0')} approved`,
            c.commission_amount_kobo,
          ],
        );
      }

      await tx.query(
        `UPDATE partner_settlement_batches
            SET status = 'approved', approved_by = $2, approved_at = now()
          WHERE id = $1`,
        [batchId, staff.id],
      );

      // Notify affected partners
      const partnerIds = [...new Set(items.map((i) => i.agent_id))];
      for (const pid of partnerIds) {
        await tx.query(
          `INSERT INTO partner_alerts (partner_id, kind, title, body, created_by)
           VALUES ($1, 'commission', 'Monthly commissions settled', $2, $3)`,
          [
            pid,
            `Your ${batch.period_year}-${String(batch.period_month).padStart(2, '0')} commission settlement (${ref}) has been approved and moved to your available withdrawable balance.`,
            staff.id,
          ],
        );
      }

      await this.audit.record(tx, staff, {
        action: 'partner.settlement_approved',
        entityType: 'partner_settlement_batch',
        entityId: batchId,
        summary: `Approved partner settlement batch ${ref} (${items.length} commissions moved to available balance).`,
        ip,
      });

      return { status: 'approved', reference: ref, settledCount: items.length };
    });
  }

  // ---- Payout Approval, Confirmation & Failed Release ----

  async decidePayout(
    staff: StaffProfile,
    payoutId: string,
    input: {
      decision: 'approved' | 'paid' | 'rejected';
      bankReference?: string;
      failureReason?: string;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const p = (
        await tx.query<{
          id: string;
          agent_id: string;
          amount_kobo: string;
          status: string;
          requested_by: string | null;
          initiated_by: string | null;
        }>(
          `SELECT id, agent_id, amount_kobo::text, status, requested_by, initiated_by
             FROM agent_payouts
            WHERE id = $1
            FOR UPDATE`,
          [payoutId],
        )
      ).rows[0];
      if (!p) throw new DomainError('NOT_FOUND', 404, 'Payout not found.');
      if (p.status === 'paid' || p.status === 'rejected') {
        throw new DomainError('INVALID_STATE', 409, 'Payout has already been finalized.');
      }

      const initiator = p.initiated_by ?? p.requested_by;
      if (
        input.decision === 'approved' &&
        initiator &&
        initiator === staff.id &&
        staff.role !== 'super_admin'
      ) {
        throw new DomainError(
          'SEPARATION_OF_DUTIES',
          403,
          'A different finance approver must approve a payout you initiated.',
        );
      }

      if (input.decision === 'paid' && !input.bankReference?.trim()) {
        throw new DomainError(
          'BANK_REF_REQUIRED',
          400,
          'Provide the confirmed bank settlement reference.',
        );
      }

      await tx.query(
        `UPDATE agent_payouts
            SET status = $2,
                bank_reference = COALESCE($3, bank_reference),
                failure_reason = COALESCE($4, failure_reason),
                approved_by = CASE WHEN $2 IN ('approved', 'paid') THEN COALESCE(approved_by, $5) ELSE approved_by END,
                approved_at = CASE WHEN $2 IN ('approved', 'paid') THEN COALESCE(approved_at, now()) ELSE approved_at END,
                paid_at = CASE WHEN $2 = 'paid' THEN now() ELSE paid_at END
          WHERE id = $1`,
        [
          payoutId,
          input.decision,
          input.bankReference?.trim() || null,
          input.failureReason?.trim() || null,
          staff.id,
        ],
      );

      // Update append-only ledger on bank confirmation (paid) or failure/rejection (release)
      const hasReservation = (
        await tx.query<{ exists: boolean }>(
          `SELECT EXISTS(
             SELECT 1 FROM partner_commission_ledger
              WHERE payout_id = $1 AND entry_type = 'reservation'
           ) AS exists`,
          [payoutId],
        )
      ).rows[0]?.exists;

      if (hasReservation && input.decision === 'paid') {
        await tx.query(
          `INSERT INTO partner_commission_ledger (
             partner_id, entry_type, bucket, amount_kobo, payout_id, reference, actor_type, actor_id, notes
           ) VALUES
             ($1, 'payout', 'reserved', $2, $3, $4, 'staff', $5, $6),
             ($1, 'payout', 'paid',     $7, $3, $4, 'staff', $5, $6)`,
          [
            p.agent_id,
            `-${p.amount_kobo}`,
            payoutId,
            input.bankReference!.trim(),
            staff.id,
            `Confirmed bank payout (${input.bankReference!.trim()})`,
            p.amount_kobo,
          ],
        );
      } else if (hasReservation && input.decision === 'rejected') {
        const relRef = `REL-${payoutId.slice(0, 8).toUpperCase()}`;
        await tx.query(
          `INSERT INTO partner_commission_ledger (
             partner_id, entry_type, bucket, amount_kobo, payout_id, reference, actor_type, actor_id, notes
           ) VALUES
             ($1, 'release', 'reserved',  $2, $3, $4, 'staff', $5, $6),
             ($1, 'release', 'available', $7, $3, $4, 'staff', $5, $6)`,
          [
            p.agent_id,
            `-${p.amount_kobo}`,
            payoutId,
            relRef,
            staff.id,
            input.failureReason?.trim() ||
              'Payout rejected/failed; reservation released back to available',
            p.amount_kobo,
          ],
        );
      }

      await tx.query(
        `INSERT INTO partner_alerts (partner_id, kind, title, body, created_by)
         VALUES ($1, 'payout', $2, $3, $4)`,
        [
          p.agent_id,
          `Payout ${input.decision}`,
          input.decision === 'paid'
            ? `Your payout has been confirmed with bank reference ${input.bankReference!.trim()}.`
            : input.decision === 'rejected'
              ? `Your payout request was rejected/released back to available balance. ${input.failureReason?.trim() || ''}`
              : 'Your payout request has been approved by Finance and queued for bank settlement.',
          staff.id,
        ],
      );

      await this.audit.record(tx, staff, {
        action: `partner.payout_${input.decision}`,
        entityType: 'agent_payout',
        entityId: payoutId,
        summary: `Marked partner payout ${payoutId} as ${input.decision}${input.bankReference ? ` (ref ${input.bankReference.trim()})` : ''}`,
        ip,
      });

      return { status: input.decision };
    });
  }

  // ---- Attribution Disputes ----

  async listDisputes() {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT d.id, d.tenant_id, t.name AS company_name,
                d.requesting_partner_id, a.name AS requesting_partner_name, a.referral_code AS requesting_partner_code,
                d.current_referral_code, d.reason, d.status, d.resolution_notes,
                d.reviewed_at::text, d.created_at::text
           FROM partner_attribution_disputes d
           JOIN tenants t ON t.id = d.tenant_id
           JOIN platform_agents a ON a.id = d.requesting_partner_id
          ORDER BY CASE WHEN d.status = 'open' THEN 0 ELSE 1 END, d.created_at DESC`,
      );
      return { disputes: rows };
    });
  }

  async resolveDispute(
    staff: StaffProfile,
    disputeId: string,
    input: { decision: 'approved' | 'rejected'; resolutionNotes: string },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const d = (
        await tx.query<{
          id: string;
          tenant_id: string;
          requesting_partner_id: string;
          status: string;
          referral_code: string;
        }>(
          `SELECT d.id, d.tenant_id, d.requesting_partner_id, d.status, a.referral_code
             FROM partner_attribution_disputes d
             JOIN platform_agents a ON a.id = d.requesting_partner_id
            WHERE d.id = $1
            FOR UPDATE OF d`,
          [disputeId],
        )
      ).rows[0];
      if (!d) throw new DomainError('NOT_FOUND', 404, 'Attribution dispute not found.');
      if (d.status !== 'open') {
        throw new DomainError('INVALID_STATE', 409, 'This dispute is already resolved.');
      }

      if (input.decision === 'approved') {
        await tx.query(`UPDATE tenants SET referral_code = $2, updated_at = now() WHERE id = $1`, [
          d.tenant_id,
          d.referral_code,
        ]);
      }

      await tx.query(
        `UPDATE partner_attribution_disputes
            SET status = $2, resolution_notes = $3, reviewed_by = $4, reviewed_at = now()
          WHERE id = $1`,
        [disputeId, input.decision, input.resolutionNotes.trim(), staff.id],
      );

      await tx.query(
        `INSERT INTO partner_alerts (partner_id, kind, title, body, created_by)
         VALUES ($1, 'commission', $2, $3, $4)`,
        [
          d.requesting_partner_id,
          `Attribution dispute ${input.decision}`,
          input.resolutionNotes.trim(),
          staff.id,
        ],
      );

      await this.audit.record(tx, staff, {
        action: 'partner.dispute_resolved',
        entityType: 'partner_attribution_dispute',
        entityId: disputeId,
        summary: `Resolved attribution dispute ${disputeId} as ${input.decision}: ${input.resolutionNotes.trim()}`,
        ip,
      });

      return { status: input.decision };
    });
  }

  // ---- Support Tickets & Partner Alerts ----

  async listTickets() {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT tk.id, tk.partner_id, a.name AS partner_name, a.email AS partner_email,
                tk.subject, tk.category, tk.message, tk.status, tk.priority,
                tk.admin_reply, tk.created_at::text, tk.updated_at::text
           FROM partner_tickets tk
           JOIN platform_agents a ON a.id = tk.partner_id
          ORDER BY CASE WHEN tk.status IN ('open', 'in_progress') THEN 0 ELSE 1 END, tk.created_at DESC`,
      );
      return { tickets: rows };
    });
  }

  async replyTicket(
    staff: StaffProfile,
    ticketId: string,
    input: { status: 'in_progress' | 'resolved' | 'closed'; adminReply: string },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const res = await tx.query<{ id: string; partner_id: string; subject: string }>(
        `UPDATE partner_tickets
            SET status = $2, admin_reply = $3, assigned_to = $4, updated_at = now()
          WHERE id = $1
          RETURNING id, partner_id, subject`,
        [ticketId, input.status, input.adminReply.trim(), staff.id],
      );
      const tk = res.rows[0];
      if (!tk) throw new DomainError('NOT_FOUND', 404, 'Ticket not found.');

      await tx.query(
        `INSERT INTO partner_alerts (partner_id, kind, title, body, created_by)
         VALUES ($1, 'campaign', $2, $3, $4)`,
        [tk.partner_id, `Support update: ${tk.subject}`, input.adminReply.trim(), staff.id],
      );

      await this.audit.record(tx, staff, {
        action: 'partner.ticket_replied',
        entityType: 'partner_ticket',
        entityId: ticketId,
        summary: `Updated partner ticket "${tk.subject}" to ${input.status}`,
        ip,
      });

      return { ok: true };
    });
  }

  async sendAlert(
    staff: StaffProfile,
    input: {
      partnerId?: string;
      kind: 'renewal' | 'commission' | 'campaign' | 'release' | 'training' | 'kyc' | 'payout';
      title: string;
      body: string;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const id = randomUUID();
      await tx.query(
        `INSERT INTO partner_alerts (id, partner_id, kind, title, body, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, input.partnerId || null, input.kind, input.title.trim(), input.body.trim(), staff.id],
      );
      await this.audit.record(tx, staff, {
        action: 'partner.alert_sent',
        entityType: 'partner_alert',
        entityId: id,
        summary: `Sent partner alert "${input.title.trim()}" (${input.partnerId ? 'targeted' : 'broadcast'})`,
        ip,
      });
      return { id };
    });
  }
}

/** "Faith-based Orgs" -> "faith_based_orgs": the stored key for a new category. */
export function categoryKey(label: string): string {
  return label
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // accents off: "Ālim" -> "alim"
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+|_+$/g, '')
    .slice(0, 40)
    .replace(/_+$/, '');
}
