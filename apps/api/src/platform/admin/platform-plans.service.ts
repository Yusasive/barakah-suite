import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { CORE_MODULES } from '../../billing/plans.js';
import { DomainError } from '../../common/domain-error.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { PlatformDbService } from './platform-db.service.js';

export type PlanTier = 'free' | 'starter' | 'growth' | 'enterprise' | 'foundation';

export interface AdminPlanVersionView {
  id: string;
  version: number;
  monthlyPrice: string;
  yearlyPrice: string;
  partnerMonthlyPrice: string;
  partnerYearlyPrice: string;
  isCurrent: boolean;
  createdAt: string;
}

export interface AdminPlanView {
  id: string;
  key: string;
  name: string;
  tier: PlanTier;
  description: string | null;
  userLimit: number | null;
  modules: string[];
  features: Record<string, boolean>;
  isActive: boolean;
  sortOrder: number;
  activeSubscribers: number;
  currentVersion: AdminPlanVersionView | null;
  versions: AdminPlanVersionView[];
}

export interface CreatePlanInput {
  key: string;
  name: string;
  tier: PlanTier;
  description?: string | null;
  userLimit: number | null;
  modules: string[];
  features: Record<string, boolean>;
  monthlyPrice: string; // kobo
  yearlyPrice: string; // kobo
  partnerMonthlyPrice?: string;
  partnerYearlyPrice?: string;
  isActive?: boolean;
  sortOrder?: number;
}

export interface UpdatePlanInput {
  name?: string;
  tier?: PlanTier;
  description?: string | null;
  userLimit?: number | null;
  modules?: string[];
  features?: Record<string, boolean>;
  monthlyPrice?: string;
  yearlyPrice?: string;
  partnerMonthlyPrice?: string;
  partnerYearlyPrice?: string;
  isActive?: boolean;
  sortOrder?: number;
}

function parseKobo(val: string, label: string): bigint {
  if (!/^\d+$/.test(val)) {
    throw new DomainError(
      'VALIDATION_ERROR',
      400,
      `${label} must be a non-negative integer kobo amount`,
    );
  }
  return BigInt(val);
}

function normalizeModules(modules: string[]): string[] {
  return [...new Set([...CORE_MODULES, ...modules.map((m) => m.trim()).filter(Boolean)])];
}

@Injectable()
export class PlatformPlansService {
  constructor(
    @Inject(PlatformDbService) private readonly db: PlatformDbService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
  ) {}

  async listPlans(): Promise<{ plans: AdminPlanView[] }> {
    return this.db.tx(async (tx) => {
      const plansRes = await tx.query<{
        id: string;
        key: string;
        name: string;
        tier: PlanTier;
        description: string | null;
        user_limit: number | null;
        modules: string[];
        features: Record<string, boolean>;
        is_active: boolean;
        sort_order: number;
        active_subscribers: number;
      }>(
        `SELECT p.id, p.key, p.name, p.tier, p.description, p.user_limit, p.modules, p.features,
                p.is_active, p.sort_order,
                (SELECT COUNT(*)::int
                   FROM subscriptions s
                   JOIN plan_versions pv ON pv.id = s.plan_version_id
                  WHERE pv.plan_id = p.id
                    AND s.status IN ('trialing', 'active', 'past_due')) AS active_subscribers
           FROM plans p
          ORDER BY p.sort_order ASC, p.name ASC`,
      );

      const versRes = await tx.query<{
        id: string;
        plan_id: string;
        version: number;
        monthly_price: string;
        yearly_price: string;
        partner_monthly_price: string;
        partner_yearly_price: string;
        is_current: boolean;
        created_at: Date;
      }>(
        `SELECT id, plan_id, version, monthly_price, yearly_price,
                partner_monthly_price, partner_yearly_price, is_current, created_at
           FROM plan_versions
          ORDER BY version DESC`,
      );

      const byPlan = new Map<string, AdminPlanVersionView[]>();
      for (const v of versRes.rows) {
        const list = byPlan.get(v.plan_id) ?? [];
        list.push({
          id: v.id,
          version: v.version,
          monthlyPrice: String(v.monthly_price),
          yearlyPrice: String(v.yearly_price),
          partnerMonthlyPrice: String(v.partner_monthly_price),
          partnerYearlyPrice: String(v.partner_yearly_price),
          isCurrent: v.is_current,
          createdAt:
            v.created_at instanceof Date ? v.created_at.toISOString() : String(v.created_at),
        });
        byPlan.set(v.plan_id, list);
      }

      return {
        plans: plansRes.rows.map((p) => {
          const versions = byPlan.get(p.id) ?? [];
          const currentVersion = versions.find((v) => v.isCurrent) ?? versions[0] ?? null;
          return {
            id: p.id,
            key: p.key,
            name: p.name,
            tier: p.tier,
            description: p.description,
            userLimit: p.user_limit,
            modules: p.modules ?? [],
            features: p.features ?? {},
            isActive: p.is_active,
            sortOrder: p.sort_order,
            activeSubscribers: p.active_subscribers,
            currentVersion,
            versions,
          };
        }),
      };
    });
  }

  async createPlan(
    staff: { id: string; name: string },
    input: CreatePlanInput,
    ip?: string,
  ): Promise<AdminPlanView> {
    const monthly = parseKobo(input.monthlyPrice, 'Monthly price');
    const yearly = parseKobo(input.yearlyPrice, 'Yearly price');
    const partnerMonthly = input.partnerMonthlyPrice
      ? parseKobo(input.partnerMonthlyPrice, 'Partner monthly price')
      : monthly / 3n;
    const partnerYearly = input.partnerYearlyPrice
      ? parseKobo(input.partnerYearlyPrice, 'Partner yearly price')
      : yearly / 3n;
    const modules = normalizeModules(input.modules);
    const planId = randomUUID();
    const versionId = randomUUID();

    await this.db.tx(async (tx) => {
      const exists = await tx.query(`SELECT 1 FROM plans WHERE key = $1`, [input.key]);
      if (exists.rowCount) {
        throw new DomainError(
          'PLAN_KEY_EXISTS',
          409,
          `A plan with key "${input.key}" already exists.`,
        );
      }
      await tx.query(
        `INSERT INTO plans (id, key, name, tier, description, user_limit, modules, features, is_active, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          planId,
          input.key,
          input.name,
          input.tier,
          input.description ?? null,
          input.userLimit,
          modules,
          JSON.stringify(input.features ?? {}),
          input.isActive ?? true,
          input.sortOrder ?? 99,
        ],
      );
      await tx.query(
        `INSERT INTO plan_versions
           (id, plan_id, version, monthly_price, yearly_price, partner_monthly_price, partner_yearly_price, is_current)
         VALUES ($1,$2,1,$3,$4,$5,$6,true)`,
        [
          versionId,
          planId,
          monthly.toString(),
          yearly.toString(),
          partnerMonthly.toString(),
          partnerYearly.toString(),
        ],
      );
      await this.audit.record(tx, staff, {
        action: 'plan_created',
        entityType: 'plan',
        entityId: planId,
        summary: `Created plan ${input.name} (${input.key}) at monthly ${monthly.toString()} kobo`,
        ip,
      });
    });

    const list = await this.listPlans();
    return list.plans.find((p) => p.id === planId)!;
  }

  async updatePlan(
    staff: { id: string; name: string },
    planId: string,
    input: UpdatePlanInput,
    ip?: string,
  ): Promise<AdminPlanView> {
    await this.db.tx(async (tx) => {
      const existing = await tx.query<{
        id: string;
        key: string;
        name: string;
        tier: PlanTier;
        description: string | null;
        user_limit: number | null;
        modules: string[];
        features: Record<string, boolean>;
        is_active: boolean;
        sort_order: number;
      }>(`SELECT * FROM plans WHERE id = $1 FOR UPDATE`, [planId]);
      if (!existing.rows[0]) {
        throw new DomainError('PLAN_NOT_FOUND', 404, 'Plan not found.');
      }
      const p = existing.rows[0];
      const nextName = input.name ?? p.name;
      const nextTier = input.tier ?? p.tier;
      const nextDesc = input.description !== undefined ? input.description : p.description;
      const nextLimit = input.userLimit !== undefined ? input.userLimit : p.user_limit;
      const nextModules = input.modules ? normalizeModules(input.modules) : p.modules;
      const nextFeatures = input.features ?? p.features;
      const nextActive = input.isActive !== undefined ? input.isActive : p.is_active;
      const nextOrder = input.sortOrder !== undefined ? input.sortOrder : p.sort_order;

      await tx.query(
        `UPDATE plans
            SET name = $2, tier = $3, description = $4, user_limit = $5,
                modules = $6, features = $7, is_active = $8, sort_order = $9
          WHERE id = $1`,
        [
          planId,
          nextName,
          nextTier,
          nextDesc,
          nextLimit,
          nextModules,
          JSON.stringify(nextFeatures),
          nextActive,
          nextOrder,
        ],
      );

      const curVerRes = await tx.query<{
        id: string;
        version: number;
        monthly_price: string;
        yearly_price: string;
        partner_monthly_price: string;
        partner_yearly_price: string;
      }>(
        `SELECT id, version, monthly_price, yearly_price, partner_monthly_price, partner_yearly_price
           FROM plan_versions
          WHERE plan_id = $1 AND is_current = true
          FOR UPDATE`,
        [planId],
      );
      const cur = curVerRes.rows[0];

      const curMonthly = cur ? BigInt(cur.monthly_price) : 0n;
      const curYearly = cur ? BigInt(cur.yearly_price) : 0n;
      const curPartnerMonthly = cur ? BigInt(cur.partner_monthly_price) : 0n;
      const curPartnerYearly = cur ? BigInt(cur.partner_yearly_price) : 0n;

      const nextMonthly =
        input.monthlyPrice !== undefined
          ? parseKobo(input.monthlyPrice, 'Monthly price')
          : curMonthly;
      const nextYearly =
        input.yearlyPrice !== undefined ? parseKobo(input.yearlyPrice, 'Yearly price') : curYearly;
      const nextPartnerMonthly =
        input.partnerMonthlyPrice !== undefined
          ? parseKobo(input.partnerMonthlyPrice, 'Partner monthly price')
          : input.monthlyPrice !== undefined
            ? nextMonthly / 3n
            : curPartnerMonthly;
      const nextPartnerYearly =
        input.partnerYearlyPrice !== undefined
          ? parseKobo(input.partnerYearlyPrice, 'Partner yearly price')
          : input.yearlyPrice !== undefined
            ? nextYearly / 3n
            : curPartnerYearly;

      const priceChanged =
        !cur ||
        nextMonthly !== curMonthly ||
        nextYearly !== curYearly ||
        nextPartnerMonthly !== curPartnerMonthly ||
        nextPartnerYearly !== curPartnerYearly;

      let bumpedToVersion: number | null = null;
      if (priceChanged) {
        await tx.query(
          `UPDATE plan_versions SET is_current = false WHERE plan_id = $1 AND is_current = true`,
          [planId],
        );
        const maxVer = (
          await tx.query<{ v: number }>(
            `SELECT COALESCE(MAX(version), 0)::int AS v FROM plan_versions WHERE plan_id = $1`,
            [planId],
          )
        ).rows[0]!.v;
        bumpedToVersion = maxVer + 1;
        await tx.query(
          `INSERT INTO plan_versions
             (id, plan_id, version, monthly_price, yearly_price, partner_monthly_price, partner_yearly_price, is_current)
           VALUES ($1,$2,$3,$4,$5,$6,$7,true)`,
          [
            randomUUID(),
            planId,
            bumpedToVersion,
            nextMonthly.toString(),
            nextYearly.toString(),
            nextPartnerMonthly.toString(),
            nextPartnerYearly.toString(),
          ],
        );
      }

      await this.audit.record(tx, staff, {
        action: 'plan_updated',
        entityType: 'plan',
        entityId: planId,
        summary: bumpedToVersion
          ? `Updated plan ${nextName} (${p.key}) and created pricing version v${bumpedToVersion}`
          : `Updated plan metadata for ${nextName} (${p.key})`,
        ip,
      });
    });

    const list = await this.listPlans();
    return list.plans.find((p) => p.id === planId)!;
  }
}
