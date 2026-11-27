import { randomUUID } from 'node:crypto';
import { ensureEmployeeForUser } from '../../hr/employee-link.js';
import { Injectable } from '@nestjs/common';
import { type DefaultRoleKey, defaultRolePermissions } from '@barakah/contracts';
import { DomainError } from '../../common/domain-error.js';
import type { Tx } from '../../db/db.service.js';
import {
  DEFAULT_CHART,
  DEFAULT_MAPPINGS,
  DEFAULT_ROLES,
  DEFAULT_SEQUENCES,
} from './default-chart.js';

export interface ProvisionInput {
  tenantId: string;
  ownerUserId: string;
  businessName: string;
  email: string;
  phone?: string;
  planKey: string;
  referralCode?: string;
  fiscalYearStartMonth?: number;
  trialDays?: number;
  graceDays?: number;
  today: Date;
}

export interface Provisioned {
  tenantId: string;
  membershipId: string;
  ownerRoleId: string;
  fiscalYearStart: string;
  periods: number;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** The 12 monthly periods of the fiscal year that contains `today`. Pure, so it is easy to test. */
export function fiscalPeriods(
  today: Date,
  startMonth: number,
): Array<{ name: string; start: string; end: string }> {
  const m0 = startMonth - 1;
  const year = today.getUTCMonth() >= m0 ? today.getUTCFullYear() : today.getUTCFullYear() - 1;
  return Array.from({ length: 12 }, (_, i) => {
    const start = new Date(Date.UTC(year, m0 + i, 1));
    const end = new Date(Date.UTC(year, m0 + i + 1, 0));
    return {
      name: `${MONTHS[start.getUTCMonth()]} ${start.getUTCFullYear()}`,
      start: iso(start),
      end: iso(end),
    };
  });
}

/**
 * Everything a new company needs, in the caller's transaction (TRD 5.6): the company, default roles, the owner,
 * chart of accounts with account mappings, fiscal periods, document numbering and settings, and a trial.
 * The caller's transaction must already be scoped to this tenant and the owner user.
 */
@Injectable()
export class ProvisioningService {
  async provision(tx: Tx, i: ProvisionInput): Promise<Provisioned> {
    const t = i.tenantId;
    const trialEnds = new Date(i.today.getTime() + (i.trialDays ?? 14) * 86_400_000);

    await tx.query(
      `INSERT INTO tenants (id, name, plan_key, trial_ends_at, fiscal_year_start_month, phone, email, referral_code)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        t,
        i.businessName,
        i.planKey,
        trialEnds.toISOString(),
        i.fiscalYearStartMonth ?? 1,
        i.phone ?? null,
        i.email,
        i.referralCode ?? null,
      ],
    );

    const roleIds = new Map<string, string>();
    for (const r of DEFAULT_ROLES) {
      const id = randomUUID();
      roleIds.set(r.key, id);
      await tx.query(
        `INSERT INTO roles (id, tenant_id, key, name, is_system) VALUES ($1,$2,$3,$4,true)`,
        [id, t, r.key, r.name],
      );
      // The Owner holds every permission through one wildcard grant, so new permissions reach it automatically.
      const grants =
        r.key === 'owner' ? ['*:*:*'] : defaultRolePermissions(r.key as DefaultRoleKey);
      for (const permission of grants) {
        await tx.query(
          `INSERT INTO role_permissions (tenant_id, role_id, permission) VALUES ($1,$2,$3)`,
          [t, id, permission],
        );
      }
    }
    const ownerRoleId = roleIds.get('owner')!;
    const membershipId = randomUUID();
    await tx.query(
      `INSERT INTO tenant_users (id, tenant_id, user_id, role_id, status) VALUES ($1,$2,$3,$4,'active')`,
      [membershipId, t, i.ownerUserId, ownerRoleId],
    );
    // the owner is the company's first employee
    await ensureEmployeeForUser(tx, {
      tenantId: t,
      userId: i.ownerUserId,
      hireDate: new Date().toISOString().slice(0, 10),
    });

    const accountIds = new Map<string, string>();
    for (const a of DEFAULT_CHART) accountIds.set(a.code, randomUUID());
    for (const a of DEFAULT_CHART) {
      await tx.query(
        `INSERT INTO accounts (id, tenant_id, code, name, type, subtype, parent_id, is_system, flags) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          accountIds.get(a.code),
          t,
          a.code,
          a.name,
          a.type,
          a.subtype,
          a.parent ? accountIds.get(a.parent) : null,
          a.system ?? false,
          JSON.stringify(a.header ? { header: true } : {}),
        ],
      );
    }
    for (const [key, code] of Object.entries(DEFAULT_MAPPINGS)) {
      await tx.query(
        `INSERT INTO account_mappings (tenant_id, key, account_id) VALUES ($1,$2,$3)`,
        [t, key, accountIds.get(code)],
      );
    }

    const periods = fiscalPeriods(i.today, i.fiscalYearStartMonth ?? 1);
    for (const p of periods) {
      await tx.query(
        `INSERT INTO fiscal_periods (id, tenant_id, name, start_date, end_date) VALUES ($1,$2,$3,$4,$5)`,
        [randomUUID(), t, p.name, p.start, p.end],
      );
    }
    for (const s of DEFAULT_SEQUENCES) {
      await tx.query(
        `INSERT INTO document_sequences (tenant_id, doc_type, scope, prefix) VALUES ($1,$2,'',$3)`,
        [t, s.docType, s.prefix],
      );
    }
    await tx.query(`INSERT INTO tenant_settings (tenant_id) VALUES ($1)`, [t]);

    // The trial: a subscription on the chosen plan, free until the trial ends (PRD BILL-004).
    const version = await tx.query(
      `SELECT pv.id FROM plan_versions pv JOIN plans p ON p.id = pv.plan_id WHERE p.key = $1 AND p.is_active AND pv.is_current`,
      [i.planKey],
    );
    if (!version.rows[0]) throw new DomainError('UNKNOWN_PLAN', 422, 'That plan does not exist');
    await tx.query(
      `INSERT INTO subscriptions (id, tenant_id, plan_version_id, status, trial_ends_at, grace_days) VALUES ($1,$2,$3,'trialing',$4,$5)`,
      [randomUUID(), t, version.rows[0].id, trialEnds.toISOString(), i.graceDays ?? 7],
    );
    const mainBranchId = randomUUID();
    await tx.query(
      `INSERT INTO branches (id, tenant_id, code, name, is_default) VALUES ($1,$2,'MAIN','Main branch',true)`,
      [mainBranchId, t],
    );
    await tx.query(
      `INSERT INTO warehouses (id, tenant_id, branch_id, code, name, is_default, is_active) VALUES ($1,$2,$3,'MAIN','Main warehouse',true,true)`,
      [randomUUID(), t, mainBranchId],
    );

    return {
      tenantId: t,
      membershipId,
      ownerRoleId,
      fiscalYearStart: periods[0]!.start,
      periods: periods.length,
    };
  }
}
