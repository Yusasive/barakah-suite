import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type {
  createFundAllocationSchema,
  foundationAccreditationSchema,
  IslamicFundType,
  updateBeneficiarySchema,
  updateIslamicDonorSchema,
} from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { DbService, type Tx } from '../db/db.service.js';
import { fundAvailability } from './foundation-logic.js';
import { loadFundAvailability } from './fund-availability.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

/** "today" for an organisation in Nigeria */
const TODAY = `(now() AT TIME ZONE 'Africa/Lagos')::date`;

/** Donor names are hidden from people who may not see anonymous donors. */
const donorName = (alias: string, seeAnon: string) =>
  `CASE WHEN ${alias}.anonymous AND ${seeAnon}::boolean = false THEN 'Anonymous donor' ELSE ${alias}.name END`;

export interface Period {
  from: string;
  to: string;
}

const STANDARD_FUNDS: Array<{
  type: IslamicFundType;
  code: string;
  name: string;
  purpose: string;
  restricted: boolean;
}> = [
  {
    type: 'zakah',
    code: 'ZAKAH',
    name: 'Zakah Fund',
    purpose: 'Zakah received, for distribution to the eight eligible categories (asnaf) only.',
    restricted: true,
  },
  {
    type: 'waqf',
    code: 'WAQF',
    name: 'Cash Waqf Fund',
    purpose: 'Endowment capital is preserved; only its returns are distributed.',
    restricted: true,
  },
  {
    type: 'sadaqah',
    code: 'SADAQAH',
    name: 'Sadaqah Fund',
    purpose: 'Voluntary charity for general welfare and relief.',
    restricted: false,
  },
  {
    type: 'general_donation',
    code: 'GENERAL',
    name: 'General Donations Fund',
    purpose: 'Unrestricted donations for programmes and running costs.',
    restricted: false,
  },
];

@Injectable()
export class FoundationService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------- Overview (dashboard)

  async overview(tenantId: string, seeAnon: boolean) {
    return this.db.forTenant(tenantId, async (tx) => {
      const byType = (
        await tx.query<{ fund_type: string; funds: number; balance_kobo: string }>(
          `SELECT fund_type, COUNT(*)::int AS funds, COALESCE(SUM(current_balance_kobo), 0)::text AS balance_kobo
             FROM islamic_funds GROUP BY fund_type ORDER BY fund_type`,
        )
      ).rows;
      const giving = (
        await tx.query<{
          month_kobo: string;
          month_count: number;
          year_kobo: string;
          donors: number;
          donations: number;
        }>(
          `SELECT COALESCE(SUM(amount_kobo) FILTER (WHERE donation_date >= date_trunc('month', ${TODAY})), 0)::text AS month_kobo,
                  COUNT(*) FILTER (WHERE donation_date >= date_trunc('month', ${TODAY}))::int AS month_count,
                  COALESCE(SUM(amount_kobo) FILTER (WHERE donation_date >= date_trunc('year', ${TODAY})), 0)::text AS year_kobo,
                  (SELECT COUNT(*) FROM islamic_donors)::int AS donors,
                  COUNT(*)::int AS donations
             FROM islamic_donations`,
        )
      ).rows[0]!;
      const welfare = (
        await tx.query<{
          beneficiaries: number;
          pending_count: number;
          pending_kobo: string;
          approved_count: number;
          approved_kobo: string;
          paid_month_kobo: string;
          paid_year_kobo: string;
          reached_year: number;
        }>(
          `SELECT (SELECT COUNT(*) FROM islamic_beneficiaries WHERE status = 'active')::int AS beneficiaries,
                  COUNT(*) FILTER (WHERE status = 'pending_approval')::int AS pending_count,
                  COALESCE(SUM(amount_kobo) FILTER (WHERE status = 'pending_approval'), 0)::text AS pending_kobo,
                  COUNT(*) FILTER (WHERE status = 'approved')::int AS approved_count,
                  COALESCE(SUM(amount_kobo) FILTER (WHERE status = 'approved'), 0)::text AS approved_kobo,
                  COALESCE(SUM(amount_kobo) FILTER (WHERE status = 'paid' AND disbursement_date >= date_trunc('month', ${TODAY})), 0)::text AS paid_month_kobo,
                  COALESCE(SUM(amount_kobo) FILTER (WHERE status = 'paid' AND disbursement_date >= date_trunc('year', ${TODAY})), 0)::text AS paid_year_kobo,
                  COUNT(DISTINCT beneficiary_id) FILTER (WHERE status = 'paid' AND disbursement_date >= date_trunc('year', ${TODAY}))::int AS reached_year
             FROM islamic_disbursements`,
        )
      ).rows[0]!;
      const waqf = (
        await tx.query<{ capital_kobo: string; assets: number }>(
          `SELECT COALESCE(SUM(capital_value_kobo), 0)::text AS capital_kobo, COUNT(*)::int AS assets
             FROM waqf_assets WHERE status = 'active'`,
        )
      ).rows[0]!;
      const recentDonations = (
        await tx.query(
          `SELECT d.id, d.receipt_no, f.name AS fund_name, f.fund_type,
                  COALESCE(${donorName('dn', '$1')}, 'General donor') AS donor_name,
                  d.amount_kobo::text, d.donation_date::text, d.method
             FROM islamic_donations d
             JOIN islamic_funds f ON f.id = d.fund_id
             LEFT JOIN islamic_donors dn ON dn.id = d.donor_id
            ORDER BY d.donation_date DESC, d.created_at DESC
            LIMIT 6`,
          [seeAnon],
        )
      ).rows;
      const awaiting = (
        await tx.query(
          `SELECT d.id, d.disbursement_no, f.name AS fund_name, b.name AS beneficiary_name,
                  d.amount_kobo::text, d.purpose, d.disbursement_date::text, d.status, d.requested_by
             FROM islamic_disbursements d
             JOIN islamic_funds f ON f.id = d.fund_id
             JOIN islamic_beneficiaries b ON b.id = d.beneficiary_id
            WHERE d.status IN ('pending_approval', 'approved')
            ORDER BY d.created_at ASC
            LIMIT 6`,
        )
      ).rows;
      const appeals = (
        await tx.query(
          `SELECT c.id, c.name, f.name AS fund_name, c.target_amount_kobo::text, c.end_date::text,
                  COALESCE((SELECT SUM(d.amount_kobo) FROM islamic_donations d WHERE d.campaign_id = c.id), 0)::text AS raised_kobo
             FROM islamic_campaigns c JOIN islamic_funds f ON f.id = c.fund_id
            WHERE c.status = 'active'
            ORDER BY c.start_date DESC
            LIMIT 4`,
        )
      ).rows;
      const fundsOf = (t: string) => byType.find((r) => r.fund_type === t);
      return {
        funds: byType.map((r) => ({
          fundType: r.fund_type,
          funds: r.funds,
          balanceKobo: r.balance_kobo,
        })),
        totalBalanceKobo: byType.reduce((s, r) => s + BigInt(r.balance_kobo), 0n).toString(),
        zakahBalanceKobo: fundsOf('zakah')?.balance_kobo ?? '0',
        waqfCashKobo: fundsOf('waqf')?.balance_kobo ?? '0',
        waqfCapitalKobo: waqf.capital_kobo,
        waqfAssets: waqf.assets,
        receivedThisMonthKobo: giving.month_kobo,
        donationsThisMonth: giving.month_count,
        receivedThisYearKobo: giving.year_kobo,
        donors: giving.donors,
        activeBeneficiaries: welfare.beneficiaries,
        pendingApprovalCount: welfare.pending_count,
        pendingApprovalKobo: welfare.pending_kobo,
        awaitingPaymentCount: welfare.approved_count,
        awaitingPaymentKobo: welfare.approved_kobo,
        distributedThisMonthKobo: welfare.paid_month_kobo,
        distributedThisYearKobo: welfare.paid_year_kobo,
        beneficiariesReachedThisYear: welfare.reached_year,
        recentDonations,
        awaiting,
        appeals,
        setup: {
          hasZakahFund: !!fundsOf('zakah'),
          hasWaqfFund: !!fundsOf('waqf'),
          funds: byType.reduce((s, r) => s + r.funds, 0),
          donors: giving.donors,
          donations: giving.donations,
          beneficiaries: welfare.beneficiaries,
        },
      };
    });
  }

  /** Creates the standard Zakah, Waqf, Sadaqah and General funds, skipping any type the organisation already has. */
  async setupStandardFunds(tenantId: string, userId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const have = new Set(
        (
          await tx.query<{ fund_type: string }>(`SELECT DISTINCT fund_type FROM islamic_funds`)
        ).rows.map((r) => r.fund_type),
      );
      const created: string[] = [];
      for (const f of STANDARD_FUNDS) {
        if (have.has(f.type)) continue;
        const ins = await tx.query(
          `INSERT INTO islamic_funds (id, tenant_id, code, name, fund_type, purpose, restricted, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (tenant_id, code) DO NOTHING`,
          [randomUUID(), tenantId, f.code, f.name, f.type, f.purpose, f.restricted, userId],
        );
        if (ins.rowCount) created.push(f.name);
      }
      if (created.length)
        await this.audit.record(tx, {
          module: 'islamic',
          action: 'fund.standard_funds_created',
          category: 'data',
          entityType: 'islamic_fund',
          entityId: tenantId,
          changes: { funds: { to: created.join(', ') } },
        });
      return { created };
    });
  }

  // ---------------------------------------------------------------- Donors

  async listDonors(tenantId: string, seeAnon: boolean) {
    return this.db.forTenant(tenantId, async (tx) => ({
      donors: (
        await tx.query(
          `SELECT dn.id, dn.donor_type, ${donorName('dn', '$1')} AS name,
                  CASE WHEN dn.anonymous AND $1::boolean = false THEN NULL ELSE dn.email END AS email,
                  CASE WHEN dn.anonymous AND $1::boolean = false THEN NULL ELSE dn.phone END AS phone,
                  dn.anonymous, dn.created_at,
                  COUNT(d.id)::int AS gifts,
                  COALESCE(SUM(d.amount_kobo), 0)::text AS total_kobo,
                  MAX(d.donation_date)::text AS last_gift_date,
                  COUNT(DISTINCT d.fund_id)::int AS funds_supported
             FROM islamic_donors dn
             LEFT JOIN islamic_donations d ON d.donor_id = dn.id
            GROUP BY dn.id
            ORDER BY MAX(d.donation_date) DESC NULLS LAST, dn.created_at DESC
            LIMIT 2000`,
          [seeAnon],
        )
      ).rows,
    }));
  }

  async getDonor(tenantId: string, id: string, seeAnon: boolean) {
    return this.db.forTenant(tenantId, async (tx) => {
      const donor = (
        await tx.query(
          `SELECT dn.id, dn.donor_type, ${donorName('dn', '$2')} AS name,
                  CASE WHEN dn.anonymous AND $2::boolean = false THEN NULL ELSE dn.email END AS email,
                  CASE WHEN dn.anonymous AND $2::boolean = false THEN NULL ELSE dn.phone END AS phone,
                  dn.anonymous, dn.created_at
             FROM islamic_donors dn WHERE dn.id = $1`,
          [id, seeAnon],
        )
      ).rows[0];
      if (!donor) throw fail('NOT_FOUND', 404, 'Donor not found.');
      const donations = (
        await tx.query(
          `SELECT d.id, d.receipt_no, f.name AS fund_name, f.fund_type, c.name AS campaign_name,
                  d.amount_kobo::text, d.donation_date::text, d.method, d.notes
             FROM islamic_donations d
             JOIN islamic_funds f ON f.id = d.fund_id
             LEFT JOIN islamic_campaigns c ON c.id = d.campaign_id
            WHERE d.donor_id = $1
            ORDER BY d.donation_date DESC, d.created_at DESC`,
          [id],
        )
      ).rows;
      return { donor, donations };
    });
  }

  async updateDonor(tenantId: string, id: string, input: z.infer<typeof updateIslamicDonorSchema>) {
    return this.db.forTenant(tenantId, async (tx) => {
      const sets: string[] = [];
      const vals: unknown[] = [id];
      const put = (col: string, v: unknown) => {
        vals.push(v);
        sets.push(`${col} = $${vals.length}`);
      };
      if (input.donorType !== undefined) put('donor_type', input.donorType);
      if (input.name !== undefined) put('name', input.name);
      if (input.email !== undefined) put('email', input.email || null);
      if (input.phone !== undefined) put('phone', input.phone || null);
      if (input.anonymous !== undefined) put('anonymous', input.anonymous);
      if (!sets.length) return { id };
      const r = await tx.query(`UPDATE islamic_donors SET ${sets.join(', ')} WHERE id = $1`, vals);
      if (!r.rowCount) throw fail('NOT_FOUND', 404, 'Donor not found.');
      await this.audit.record(tx, {
        module: 'islamic',
        action: 'donor.updated',
        category: 'data',
        entityType: 'islamic_donor',
        entityId: id,
      });
      return { id };
    });
  }

  // ---------------------------------------------------------------- Donations received

  async listDonations(
    tenantId: string,
    seeAnon: boolean,
    f: Partial<Period> & { fundId?: string; fundType?: string; campaignId?: string },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const where: string[] = [];
      const vals: unknown[] = [seeAnon];
      const add = (sql: string, v: unknown) => {
        vals.push(v);
        where.push(sql.replace('?', `$${vals.length}`));
      };
      if (f.from) add('d.donation_date >= ?::date', f.from);
      if (f.to) add('d.donation_date <= ?::date', f.to);
      if (f.fundId) add('d.fund_id = ?::uuid', f.fundId);
      if (f.fundType) add('f.fund_type = ?', f.fundType);
      if (f.campaignId) add('d.campaign_id = ?::uuid', f.campaignId);
      const cond = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const rows = (
        await tx.query<Record<string, unknown> & { total_count: number; total_sum: string }>(
          `SELECT d.id, d.receipt_no, d.fund_id, f.name AS fund_name, f.fund_type,
                  d.campaign_id, c.name AS campaign_name, d.donor_id,
                  COALESCE(${donorName('dn', '$1')}, 'General donor') AS donor_name,
                  d.amount_kobo::text, d.donation_date::text, d.method, d.notes,
                  (COUNT(*) OVER ())::int AS total_count,
                  (SUM(d.amount_kobo) OVER ())::text AS total_sum
             FROM islamic_donations d
             JOIN islamic_funds f ON f.id = d.fund_id
             LEFT JOIN islamic_donors dn ON dn.id = d.donor_id
             LEFT JOIN islamic_campaigns c ON c.id = d.campaign_id
             ${cond}
            ORDER BY d.donation_date DESC, d.created_at DESC
            LIMIT 1000`,
          vals,
        )
      ).rows;
      const totals = { count: rows[0]?.total_count ?? 0, total_kobo: rows[0]?.total_sum ?? '0' };
      const donations = rows.map(({ total_count: _c, total_sum: _s, ...r }) => r);
      return { donations, count: totals.count, totalKobo: totals.total_kobo };
    });
  }

  // ---------------------------------------------------------------- Beneficiaries

  async listBeneficiaries(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => ({
      beneficiaries: (
        await tx.query(
          `SELECT b.id, b.name, b.category, b.phone, b.household_size, b.address, b.status, b.created_at,
                  (COALESCE((SELECT SUM(d.amount_kobo) FROM islamic_disbursements d WHERE d.beneficiary_id = b.id AND d.status = 'paid'), 0)
                   + COALESCE((SELECT SUM(t.amount_kobo) FROM waqf_transactions t WHERE t.beneficiary_id = b.id AND t.txn_type = 'distribution'), 0))::text
                    AS received_kobo,
                  (SELECT COUNT(*) FROM islamic_disbursements d WHERE d.beneficiary_id = b.id AND d.status = 'paid')::int AS payments,
                  GREATEST(
                    (SELECT MAX(d.disbursement_date) FROM islamic_disbursements d WHERE d.beneficiary_id = b.id AND d.status = 'paid'),
                    (SELECT MAX(t.txn_date) FROM waqf_transactions t WHERE t.beneficiary_id = b.id AND t.txn_type = 'distribution')
                  )::text AS last_support_date
             FROM islamic_beneficiaries b
            ORDER BY b.name ASC
            LIMIT 5000`,
        )
      ).rows,
    }));
  }

  async getBeneficiary(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const beneficiary = (
        await tx.query(
          `SELECT id, name, category, phone, household_size, address, notes, status, created_at
             FROM islamic_beneficiaries WHERE id = $1`,
          [id],
        )
      ).rows[0];
      if (!beneficiary) throw fail('NOT_FOUND', 404, 'Beneficiary not found.');
      const disbursements = (
        await tx.query(
          `SELECT d.id, d.disbursement_no, f.name AS fund_name, f.fund_type, p.name AS project_name,
                  d.amount_kobo::text, d.purpose, d.disbursement_date::text, d.method, d.status
             FROM islamic_disbursements d
             JOIN islamic_funds f ON f.id = d.fund_id
             LEFT JOIN projects p ON p.id = d.project_id
            WHERE d.beneficiary_id = $1
            ORDER BY d.disbursement_date DESC, d.created_at DESC`,
          [id],
        )
      ).rows;
      const waqf = (
        await tx.query(
          `SELECT t.id, w.name AS asset_name, t.amount_kobo::text, t.txn_date::text, t.description
             FROM waqf_transactions t JOIN waqf_assets w ON w.id = t.waqf_asset_id
            WHERE t.beneficiary_id = $1 AND t.txn_type = 'distribution'
            ORDER BY t.txn_date DESC`,
          [id],
        )
      ).rows;
      const loans = (
        await tx.query(
          `SELECT id, loan_no, principal_kobo::text, repaid_kobo::text, status, disbursed_date::text
             FROM qard_hasan_loans WHERE beneficiary_id = $1 ORDER BY disbursed_date DESC`,
          [id],
        )
      ).rows;
      return { beneficiary, disbursements, waqf, loans };
    });
  }

  async updateBeneficiary(
    tenantId: string,
    id: string,
    input: z.infer<typeof updateBeneficiarySchema>,
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const sets: string[] = [];
      const vals: unknown[] = [id];
      const put = (col: string, v: unknown) => {
        vals.push(v);
        sets.push(`${col} = $${vals.length}`);
      };
      if (input.name !== undefined) put('name', input.name);
      if (input.category !== undefined) put('category', input.category);
      if (input.phone !== undefined) put('phone', input.phone || null);
      if (input.householdSize !== undefined) put('household_size', input.householdSize);
      if (input.address !== undefined) put('address', input.address || null);
      if (input.notes !== undefined) put('notes', input.notes || null);
      if (input.status !== undefined) put('status', input.status);
      if (!sets.length) return { id };
      const r = await tx.query(
        `UPDATE islamic_beneficiaries SET ${sets.join(', ')} WHERE id = $1`,
        vals,
      );
      if (!r.rowCount) throw fail('NOT_FOUND', 404, 'Beneficiary not found.');
      await this.audit.record(tx, {
        module: 'islamic',
        action: 'beneficiary.updated',
        category: 'data',
        entityType: 'islamic_beneficiary',
        entityId: id,
        changes: input.status ? { status: { to: input.status } } : undefined,
      });
      return { id };
    });
  }

  // ---------------------------------------------------------------- Zakah / Waqf / other fund types

  async fundTypeSummary(tenantId: string, fundType: IslamicFundType, seeAnon: boolean) {
    return this.db.forTenant(tenantId, async (tx) => {
      const funds = (
        await tx.query<{
          id: string;
          code: string;
          name: string;
          purpose: string;
          restricted: boolean;
          balance_kobo: string;
          received_kobo: string;
          received_year_kobo: string;
          distributed_kobo: string;
          pending_kobo: string;
        }>(
          `SELECT f.id, f.code, f.name, f.purpose, f.restricted, f.current_balance_kobo::text AS balance_kobo,
                  COALESCE((SELECT SUM(d.amount_kobo) FROM islamic_donations d WHERE d.fund_id = f.id), 0)::text AS received_kobo,
                  COALESCE((SELECT SUM(d.amount_kobo) FROM islamic_donations d WHERE d.fund_id = f.id AND d.donation_date >= date_trunc('year', ${TODAY})), 0)::text AS received_year_kobo,
                  COALESCE((SELECT SUM(b.amount_kobo) FROM islamic_disbursements b WHERE b.fund_id = f.id AND b.status = 'paid'), 0)::text AS distributed_kobo,
                  COALESCE((SELECT SUM(b.amount_kobo) FROM islamic_disbursements b WHERE b.fund_id = f.id AND b.status IN ('pending_approval', 'approved')), 0)::text AS pending_kobo
             FROM islamic_funds f
            WHERE f.fund_type = $1
            ORDER BY f.name ASC`,
          [fundType],
        )
      ).rows;
      const withAvail = [];
      for (const f of funds) {
        const a = await loadFundAvailability(tx, f.id);
        withAvail.push({
          ...f,
          reserved_kobo: a.reservedKobo.toString(),
          unallocated_kobo: a.unallocatedKobo.toString(),
        });
      }
      const byCategory = (
        await tx.query(
          `SELECT b.category, COUNT(*)::int AS payments, COUNT(DISTINCT d.beneficiary_id)::int AS beneficiaries,
                  COALESCE(SUM(d.amount_kobo), 0)::text AS total_kobo
             FROM islamic_disbursements d
             JOIN islamic_funds f ON f.id = d.fund_id
             JOIN islamic_beneficiaries b ON b.id = d.beneficiary_id
            WHERE f.fund_type = $1 AND d.status = 'paid'
            GROUP BY b.category
            ORDER BY SUM(d.amount_kobo) DESC`,
          [fundType],
        )
      ).rows;
      const receipts = (
        await tx.query(
          `SELECT d.id, d.receipt_no, f.name AS fund_name,
                  COALESCE(${donorName('dn', '$2')}, 'General donor') AS donor_name,
                  d.amount_kobo::text, d.donation_date::text, d.method
             FROM islamic_donations d
             JOIN islamic_funds f ON f.id = d.fund_id
             LEFT JOIN islamic_donors dn ON dn.id = d.donor_id
            WHERE f.fund_type = $1
            ORDER BY d.donation_date DESC, d.created_at DESC
            LIMIT 20`,
          [fundType, seeAnon],
        )
      ).rows;
      const distributions = (
        await tx.query(
          `SELECT d.id, d.disbursement_no, f.name AS fund_name, b.name AS beneficiary_name, b.category,
                  d.amount_kobo::text, d.purpose, d.disbursement_date::text, d.status
             FROM islamic_disbursements d
             JOIN islamic_funds f ON f.id = d.fund_id
             JOIN islamic_beneficiaries b ON b.id = d.beneficiary_id
            WHERE f.fund_type = $1
            ORDER BY d.created_at DESC
            LIMIT 20`,
          [fundType],
        )
      ).rows;
      const sum = (
        k: 'balance_kobo' | 'received_year_kobo' | 'distributed_kobo' | 'pending_kobo',
      ) => funds.reduce((s, f) => s + BigInt(f[k]), 0n).toString();
      return {
        fundType,
        funds: withAvail,
        totals: {
          balanceKobo: sum('balance_kobo'),
          receivedThisYearKobo: sum('received_year_kobo'),
          distributedKobo: sum('distributed_kobo'),
          pendingKobo: sum('pending_kobo'),
        },
        byCategory,
        receipts,
        distributions,
      };
    });
  }

  // ---------------------------------------------------------------- Fund allocation & distribution

  async allocations(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const funds = (
        await tx.query<{
          id: string;
          code: string;
          name: string;
          fund_type: string;
          balance_kobo: string;
        }>(
          `SELECT id, code, name, fund_type, current_balance_kobo::text AS balance_kobo
             FROM islamic_funds ORDER BY name ASC`,
        )
      ).rows;
      const lines = (
        await tx.query<{
          fund_id: string;
          project_id: string;
          project_name: string;
          project_status: string;
          allocated: string;
          spent: string;
        }>(
          `SELECT a.fund_id, a.project_id, p.name AS project_name, p.status AS project_status,
                  SUM(a.amount_kobo)::text AS allocated,
                  COALESCE((SELECT SUM(d.amount_kobo) FROM islamic_disbursements d
                             WHERE d.fund_id = a.fund_id AND d.project_id = a.project_id AND d.status = 'paid'), 0)::text AS spent
             FROM islamic_fund_allocations a
             JOIN projects p ON p.id = a.project_id
            GROUP BY a.fund_id, a.project_id, p.name, p.status
            ORDER BY p.name ASC`,
        )
      ).rows;
      const fundRows = funds.map((f) => {
        const mine = lines.filter((l) => l.fund_id === f.id);
        const a = fundAvailability(
          BigInt(f.balance_kobo),
          mine.map((l) => ({
            projectId: l.project_id,
            allocatedKobo: BigInt(l.allocated),
            spentKobo: BigInt(l.spent),
          })),
        );
        return {
          ...f,
          allocated_kobo: mine.reduce((s, l) => s + BigInt(l.allocated), 0n).toString(),
          reserved_kobo: a.reservedKobo.toString(),
          unallocated_kobo: a.unallocatedKobo.toString(),
        };
      });
      const programmes = lines.map((l) => {
        const allocated = BigInt(l.allocated);
        const spent = BigInt(l.spent);
        return {
          fund_id: l.fund_id,
          fund_name: funds.find((f) => f.id === l.fund_id)?.name ?? '',
          project_id: l.project_id,
          project_name: l.project_name,
          project_status: l.project_status,
          allocated_kobo: allocated.toString(),
          spent_kobo: spent.toString(),
          remaining_kobo: (allocated > spent ? allocated - spent : 0n).toString(),
        };
      });
      const history = (
        await tx.query(
          `SELECT a.id, f.name AS fund_name, p.name AS project_name, a.amount_kobo::text,
                  a.allocation_date::text, a.note
             FROM islamic_fund_allocations a
             JOIN islamic_funds f ON f.id = a.fund_id
             JOIN projects p ON p.id = a.project_id
            ORDER BY a.allocation_date DESC, a.created_at DESC
            LIMIT 200`,
        )
      ).rows;
      const byCategory = (
        await tx.query(
          `SELECT f.fund_type, b.category, COALESCE(SUM(d.amount_kobo), 0)::text AS total_kobo,
                  COUNT(DISTINCT d.beneficiary_id)::int AS beneficiaries
             FROM islamic_disbursements d
             JOIN islamic_funds f ON f.id = d.fund_id
             JOIN islamic_beneficiaries b ON b.id = d.beneficiary_id
            WHERE d.status = 'paid'
            GROUP BY f.fund_type, b.category
            ORDER BY f.fund_type, SUM(d.amount_kobo) DESC`,
        )
      ).rows;
      return { funds: fundRows, programmes, history, byCategory };
    });
  }

  async allocate(
    tenantId: string,
    userId: string,
    input: z.infer<typeof createFundAllocationSchema>,
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const fund = (
        await tx.query<{ name: string; fund_type: string }>(
          `SELECT name, fund_type FROM islamic_funds WHERE id = $1 FOR UPDATE`,
          [input.fundId],
        )
      ).rows[0];
      if (!fund) throw fail('NOT_FOUND', 404, 'Fund not found.');
      if (fund.fund_type === 'waqf')
        throw fail(
          'WAQF_CAPITAL_PROTECTED',
          409,
          'Waqf capital is preserved and cannot be allocated for spending. Distribute its returns from the Waqf register.',
        );
      const project = (
        await tx.query<{ name: string; status: string }>(
          `SELECT name, status FROM projects WHERE id = $1`,
          [input.projectId],
        )
      ).rows[0];
      if (!project) throw fail('NOT_FOUND', 404, 'Programme not found.');
      if (project.status === 'completed' || project.status === 'cancelled')
        throw fail(
          'PROGRAMME_CLOSED',
          409,
          `${project.name} is ${project.status}. Allocate to an open programme.`,
        );
      const avail = await loadFundAvailability(tx, input.fundId);
      if (BigInt(input.amountKobo) > avail.unallocatedKobo)
        throw fail(
          'ALLOCATION_EXCEEDS_BALANCE',
          409,
          `${fund.name} has ${naira(avail.unallocatedKobo)} not yet allocated. Allocate no more than that.`,
        );
      const id = randomUUID();
      await tx.query(
        `INSERT INTO islamic_fund_allocations (id, tenant_id, fund_id, project_id, amount_kobo, allocation_date, note, created_by)
         VALUES ($1, $2, $3, $4, $5::bigint, $6::date, $7, $8)`,
        [
          id,
          tenantId,
          input.fundId,
          input.projectId,
          input.amountKobo,
          input.allocationDate,
          input.note ?? null,
          userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'islamic',
        action: 'fund.allocated',
        category: 'financial',
        entityType: 'islamic_fund_allocation',
        entityId: id,
        changes: { amountKobo: { to: input.amountKobo }, programme: { to: project.name } },
      });
      return { id };
    });
  }

  // ---------------------------------------------------------------- Reports

  async reports(tenantId: string, seeAnon: boolean, p: Period) {
    return this.db.forTenant(tenantId, async (tx) => {
      const q = async (sql: string, vals: unknown[] = [p.from, p.to]) =>
        (await tx.query(sql, vals)).rows;
      const totals = (
        await q(
          `SELECT
             COALESCE((SELECT SUM(amount_kobo) FROM islamic_donations WHERE donation_date BETWEEN $1::date AND $2::date), 0)::text AS received_kobo,
             (SELECT COUNT(*) FROM islamic_donations WHERE donation_date BETWEEN $1::date AND $2::date)::int AS donations,
             (SELECT COUNT(DISTINCT donor_id) FROM islamic_donations WHERE donor_id IS NOT NULL AND donation_date BETWEEN $1::date AND $2::date)::int AS donors,
             COALESCE((SELECT SUM(amount_kobo) FROM islamic_disbursements WHERE status = 'paid' AND disbursement_date BETWEEN $1::date AND $2::date), 0)::text AS distributed_kobo,
             (SELECT COUNT(DISTINCT beneficiary_id) FROM islamic_disbursements WHERE status = 'paid' AND disbursement_date BETWEEN $1::date AND $2::date)::int AS beneficiaries`,
        )
      )[0];
      const donationsByFund = await q(
        `SELECT f.name AS fund_name, f.fund_type, COUNT(d.id)::int AS donations, COALESCE(SUM(d.amount_kobo), 0)::text AS total_kobo
           FROM islamic_donations d JOIN islamic_funds f ON f.id = d.fund_id
          WHERE d.donation_date BETWEEN $1::date AND $2::date
          GROUP BY f.name, f.fund_type ORDER BY SUM(d.amount_kobo) DESC`,
      );
      const donationsByMonth = await q(
        `SELECT to_char(date_trunc('month', d.donation_date), 'YYYY-MM') AS month,
                COUNT(*)::int AS donations, SUM(d.amount_kobo)::text AS total_kobo
           FROM islamic_donations d
          WHERE d.donation_date BETWEEN $1::date AND $2::date
          GROUP BY 1 ORDER BY 1`,
      );
      const donationsByMethod = await q(
        `SELECT method, COUNT(*)::int AS donations, SUM(amount_kobo)::text AS total_kobo
           FROM islamic_donations WHERE donation_date BETWEEN $1::date AND $2::date
          GROUP BY method ORDER BY SUM(amount_kobo) DESC`,
      );
      const topDonors = await q(
        `SELECT ${donorName('dn', '$3')} AS donor_name, dn.donor_type, COUNT(d.id)::int AS donations,
                SUM(d.amount_kobo)::text AS total_kobo
           FROM islamic_donations d JOIN islamic_donors dn ON dn.id = d.donor_id
          WHERE d.donation_date BETWEEN $1::date AND $2::date
          GROUP BY dn.id ORDER BY SUM(d.amount_kobo) DESC LIMIT 25`,
        [p.from, p.to, seeAnon],
      );
      const distributionsByCategory = await q(
        `SELECT b.category, COUNT(d.id)::int AS payments, COUNT(DISTINCT d.beneficiary_id)::int AS beneficiaries,
                SUM(d.amount_kobo)::text AS total_kobo
           FROM islamic_disbursements d JOIN islamic_beneficiaries b ON b.id = d.beneficiary_id
          WHERE d.status = 'paid' AND d.disbursement_date BETWEEN $1::date AND $2::date
          GROUP BY b.category ORDER BY SUM(d.amount_kobo) DESC`,
      );
      const distributionsByFund = await q(
        `SELECT f.name AS fund_name, f.fund_type, COUNT(d.id)::int AS payments, SUM(d.amount_kobo)::text AS total_kobo
           FROM islamic_disbursements d JOIN islamic_funds f ON f.id = d.fund_id
          WHERE d.status = 'paid' AND d.disbursement_date BETWEEN $1::date AND $2::date
          GROUP BY f.name, f.fund_type ORDER BY SUM(d.amount_kobo) DESC`,
      );
      const distributionsByProgramme = await q(
        `SELECT COALESCE(p.name, 'Not linked to a programme') AS programme, COUNT(d.id)::int AS payments,
                COUNT(DISTINCT d.beneficiary_id)::int AS beneficiaries, SUM(d.amount_kobo)::text AS total_kobo
           FROM islamic_disbursements d LEFT JOIN projects p ON p.id = d.project_id
          WHERE d.status = 'paid' AND d.disbursement_date BETWEEN $1::date AND $2::date
          GROUP BY p.name ORDER BY SUM(d.amount_kobo) DESC`,
      );
      const fundStatement = await q(
        `SELECT f.code, f.name AS fund_name, f.fund_type, f.restricted,
                COALESCE((SELECT SUM(d.amount_kobo) FROM islamic_donations d WHERE d.fund_id = f.id AND d.donation_date BETWEEN $1::date AND $2::date), 0)::text AS received_kobo,
                COALESCE((SELECT SUM(b.amount_kobo) FROM islamic_disbursements b WHERE b.fund_id = f.id AND b.status = 'paid' AND b.disbursement_date BETWEEN $1::date AND $2::date), 0)::text AS distributed_kobo,
                f.current_balance_kobo::text AS balance_kobo
           FROM islamic_funds f ORDER BY f.restricted DESC, f.name ASC`,
      );
      return {
        period: p,
        totals,
        donationsByFund,
        donationsByMonth,
        donationsByMethod,
        topDonors,
        distributionsByCategory,
        distributionsByFund,
        distributionsByProgramme,
        fundStatement,
      };
    });
  }

  /** "today" in Lagos, for default report periods */
  async today(tenantId: string): Promise<string> {
    return this.db.forTenant(tenantId, async (tx: Tx) => {
      const r = await tx.query<{ d: string }>(`SELECT ${TODAY}::text AS d`);
      return r.rows[0]!.d;
    });
  }

  // ---------------------------------------------------------------- Accreditation & featuring

  /** This organisation's place among the accredited foundations, and its open or last requests. */
  async listing(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const foundation =
        (
          await tx.query(
            `SELECT id, name, registration_no, email, phone, focus, description, location, website,
                    bank_name, bank_account_no, bank_account_name, status, is_featured,
                    featured_at::text, approved_at::text
               FROM zakah_foundations WHERE organisation_tenant_id = $1`,
            [tenantId],
          )
        ).rows[0] ?? null;
      const requests = (
        await tx.query(
          `SELECT DISTINCT ON (kind) id, kind, status, details, note, decision_note,
                  reviewed_at::text, created_at::text
             FROM foundation_listing_requests
            ORDER BY kind, created_at DESC`,
        )
      ).rows;
      const org = (await tx.query(`SELECT name FROM tenants WHERE id = $1`, [tenantId])).rows[0];
      return {
        foundation,
        accreditation: requests.find((r) => r.kind === 'accreditation') ?? null,
        feature: requests.find((r) => r.kind === 'feature') ?? null,
        organisationName: (org?.name as string | undefined) ?? '',
      };
    });
  }

  async applyForAccreditation(
    tenantId: string,
    userId: string,
    input: z.infer<typeof foundationAccreditationSchema>,
  ) {
    const { note, ...details } = input;
    return this.openRequest(tenantId, userId, 'accreditation', details, note);
  }

  async requestFeature(tenantId: string, userId: string, note?: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const f = (
        await tx.query(
          `SELECT status, is_featured FROM zakah_foundations WHERE organisation_tenant_id = $1`,
          [tenantId],
        )
      ).rows[0];
      if (!f || f.status !== 'active')
        throw fail(
          'NOT_ACCREDITED',
          409,
          'Only an accredited foundation can ask to be featured. Apply for accreditation first.',
        );
      if (f.is_featured)
        throw fail('ALREADY_FEATURED', 409, 'Your foundation is already featured.');
      return this.insertRequest(tx, tenantId, userId, 'feature', {}, note);
    });
  }

  async withdrawListingRequest(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `UPDATE foundation_listing_requests SET status = 'withdrawn', updated_at = now()
          WHERE id = $1 AND status = 'pending' RETURNING id`,
        [id],
      );
      if (!r.rowCount) throw fail('NOT_FOUND', 404, 'No open request to withdraw.');
      return { id, status: 'withdrawn' };
    });
  }

  private async openRequest(
    tenantId: string,
    userId: string,
    kind: 'accreditation' | 'feature',
    details: Record<string, unknown>,
    note?: string,
  ) {
    return this.db.forTenant(tenantId, (tx) =>
      this.insertRequest(tx, tenantId, userId, kind, details, note),
    );
  }

  private async insertRequest(
    tx: Tx,
    tenantId: string,
    userId: string,
    kind: 'accreditation' | 'feature',
    details: Record<string, unknown>,
    note?: string,
  ) {
    const open = await tx.query(
      `SELECT 1 FROM foundation_listing_requests WHERE kind = $1 AND status = 'pending'`,
      [kind],
    );
    if (open.rowCount)
      throw fail(
        'REQUEST_PENDING',
        409,
        kind === 'feature'
          ? 'Your request to be featured is already with the Barakah team.'
          : 'Your accreditation request is already with the Barakah team.',
      );
    const id = randomUUID();
    await tx.query(
      `INSERT INTO foundation_listing_requests (id, tenant_id, kind, details, note, created_by)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
      [id, tenantId, kind, JSON.stringify(details), note || null, userId],
    );
    await this.audit.record(tx, {
      module: 'islamic',
      action: `foundation.${kind}_requested`,
      category: 'data',
      entityType: 'foundation_listing_request',
      entityId: id,
      changes: { status: { to: 'pending' } },
    });
    return { id, kind, status: 'pending' };
  }
}

function naira(kobo: bigint): string {
  const whole = kobo / 100n;
  const frac = (kobo % 100n).toString().padStart(2, '0');
  return `NGN ${whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${frac}`;
}
