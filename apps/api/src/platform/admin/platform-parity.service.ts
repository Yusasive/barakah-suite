import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AuthService } from '../../auth/auth.service.js';
import { DomainError } from '../../common/domain-error.js';
import { PlatformAuditService } from './platform-audit.service.js';
import type { StaffProfile } from './platform-auth.service.js';
import { PlatformDbService, type PTx } from './platform-db.service.js';
import { PERMISSIONS } from './staff-permissions.js';
import { csvCell } from '../../common/csv.js';
import { pageSql, type Page } from './paging.js';

const CUSTOMER_EXPORT_MAX = 10_000;

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

function maskAccountNumber(num: string | null): string | null {
  if (!num) return null;
  if (num.length <= 4) return num;
  return `${'*'.repeat(num.length - 4)}${num.slice(-4)}`;
}

@Injectable()
export class PlatformParityService {
  constructor(
    @Inject(PlatformDbService) private readonly db: PlatformDbService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  async listRoles() {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        key: string;
        name: string;
        description: string | null;
        permissions: string[];
        is_system: boolean;
        is_active: boolean;
        staff_count: number;
      }>(
        `SELECT r.key, r.name, r.description, r.permissions, r.is_system, r.is_active,
                COUNT(u.id)::int AS staff_count
           FROM platform_roles r
           LEFT JOIN platform_users u ON u.role = r.key
          GROUP BY r.key
          ORDER BY r.is_system DESC, r.name ASC`,
      );
      return {
        roles: rows,
        allPermissions: [...PERMISSIONS],
      };
    });
  }

  async createRole(
    staff: StaffProfile,
    input: { key: string; name: string; description?: string; permissions: string[] },
    ip?: string,
  ) {
    const key = input.key.trim().toLowerCase();
    const perms = input.permissions.filter((p) => (PERMISSIONS as readonly string[]).includes(p));
    return this.db.tx(async (tx) => {
      try {
        await tx.query(
          `INSERT INTO platform_roles (key, name, description, permissions, is_system, is_active)
           VALUES ($1, $2, $3, $4::text[], false, true)`,
          [key, input.name.trim(), input.description?.trim() || null, perms],
        );
      } catch (e) {
        if ((e as { code?: string }).code === '23505') {
          throw fail('CONFLICT', 409, `Role "${key}" already exists.`);
        }
        throw e;
      }

      await this.audit.record(tx, staff, {
        action: 'platform_role.created',
        entityType: 'platform_role',
        entityId: key,
        summary: `Created admin role "${key}" (${perms.length} permissions).`,
        ip,
      });
      return { key, name: input.name.trim(), permissions: perms };
    });
  }

  async updateRole(
    staff: StaffProfile,
    key: string,
    input: {
      name?: string;
      description?: string | null;
      permissions?: string[];
      isActive?: boolean;
    },
    ip?: string,
  ) {
    if (key === 'super_admin' && (input.permissions || input.isActive === false)) {
      throw fail(
        'SYSTEM_ROLE_LOCKED',
        409,
        'Super admin permissions and active status are locked and cannot be restricted.',
      );
    }

    const perms = input.permissions
      ? input.permissions.filter((p) => (PERMISSIONS as readonly string[]).includes(p))
      : null;

    return this.db.tx(async (tx) => {
      const existing = await tx.query<{ key: string }>(
        `SELECT key FROM platform_roles WHERE key = $1 FOR UPDATE`,
        [key],
      );
      if (!existing.rows[0]) throw fail('NOT_FOUND', 404, 'Admin role not found.');

      await tx.query(
        `UPDATE platform_roles
            SET name = COALESCE($2, name),
                description = CASE WHEN $3::boolean THEN $4 ELSE description END,
                permissions = COALESCE($5::text[], permissions),
                is_active = COALESCE($6::boolean, is_active),
                updated_at = now()
          WHERE key = $1`,
        [
          key,
          input.name?.trim() ?? null,
          input.description !== undefined,
          input.description ?? null,
          perms,
          input.isActive ?? null,
        ],
      );

      await this.audit.record(tx, staff, {
        action: 'platform_role.updated',
        entityType: 'platform_role',
        entityId: key,
        summary: `Updated admin role "${key}".`,
        ip,
      });
      return { key, updated: true };
    });
  }

  async deleteRole(staff: StaffProfile, key: string, ip?: string) {
    return this.db.tx(async (tx) => {
      const existing = await tx.query<{ key: string; is_system: boolean }>(
        `SELECT key, is_system FROM platform_roles WHERE key = $1 FOR UPDATE`,
        [key],
      );
      const role = existing.rows[0];
      if (!role) throw fail('NOT_FOUND', 404, 'Admin role not found.');
      if (role.is_system) {
        throw fail('SYSTEM_ROLE_LOCKED', 409, 'Built-in system roles cannot be deleted.');
      }
      const inUse = await tx.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM platform_users WHERE role = $1`,
        [key],
      );
      if ((inUse.rows[0]?.n ?? 0) > 0) {
        throw fail('ROLE_IN_USE', 409, 'Reassign all staff members before deleting this role.');
      }
      await tx.query(`DELETE FROM platform_roles WHERE key = $1`, [key]);
      await this.audit.record(tx, staff, {
        action: 'platform_role.deleted',
        entityType: 'platform_role',
        entityId: key,
        summary: `Deleted admin role "${key}".`,
        ip,
      });
      return { deleted: true };
    });
  }

  async createCompany(
    staff: StaffProfile,
    input: {
      businessName: string;
      ownerName: string;
      email: string;
      phone: string;
      password: string;
      planKey?: string;
      referralCode?: string;
    },
    ip?: string,
  ) {
    // a business onboarded for a partner is credited to them, so their code must be one that earns
    const partner = input.referralCode?.trim()
      ? await this.db.tx((tx) => creditablePartner(tx, input.referralCode!))
      : null;
    if (input.referralCode?.trim() && !partner) {
      throw new DomainError(
        'INVALID_REFERRAL_CODE',
        400,
        'That partner code is not an active partner. Check the code, or leave it blank.',
      );
    }

    const out = await this.auth.register(
      {
        businessName: input.businessName,
        ownerName: input.ownerName,
        email: input.email,
        phone: input.phone,
        password: input.password,
        planKey: input.planKey,
        referralCode: partner?.referral_code,
      },
      randomUUID(),
    );

    await this.db.tx(async (tx) => {
      await this.audit.record(tx, staff, {
        action: 'company.created_by_admin',
        entityType: 'company',
        entityId: out.tenantId,
        summary: `Onboarded business "${input.businessName}" (owner: ${input.email})${
          partner ? `, credited to partner ${partner.name} (${partner.referral_code})` : ''
        }.`,
        ip,
      });
    });

    return out;
  }

  async partnerOptions() {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        name: string;
        organization_name: string | null;
        referral_code: string;
        category: string;
        onboarding_stage: string;
      }>(
        `SELECT id, name, organization_name, referral_code, category, onboarding_stage
           FROM platform_agents
          WHERE ${CREDITABLE}
          ORDER BY name`,
      );
      return {
        partners: rows.map((r) => ({
          id: r.id,
          name: r.name,
          organizationName: r.organization_name,
          referralCode: r.referral_code,
          category: r.category,
          // commission only accrues once onboarding is finished; the form says so
          activated: r.onboarding_stage === 'active',
        })),
      };
    });
  }

  async listLinkedAccounts(
    tenantId?: string,
    reveal = false,
    page: Page = { limit: 50, offset: 0 },
  ) {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        tenant_id: string;
        company_name: string;
        name: string;
        bank_name: string | null;
        account_number: string | null;
        currency: string;
        is_default: boolean;
        is_active: boolean;
        created_at: string;
      }>(
        `SELECT count(*) OVER()::int AS total_count, b.id, b.tenant_id, t.name AS company_name, b.name, b.bank_name,
                b.account_number, b.currency, b.is_default, b.is_active, b.created_at::text
           FROM bank_accounts b
           JOIN tenants t ON t.id = b.tenant_id
          WHERE ($1::uuid IS NULL OR b.tenant_id = $1)
          ORDER BY b.created_at DESC
          ${pageSql(page)}`,
        [tenantId ?? null],
      );
      return {
        accounts: rows.map((r) => ({
          id: r.id,
          tenantId: r.tenant_id,
          companyName: r.company_name,
          name: r.name,
          bankName: r.bank_name,
          accountNumberMasked: reveal ? r.account_number : maskAccountNumber(r.account_number),
          currency: r.currency,
          isDefault: r.is_default,
          isActive: r.is_active,
          createdAt: r.created_at,
        })),
        total: rows.length ? Number((rows[0] as { total_count?: unknown }).total_count) : 0,
        ...page,
      };
    });
  }

  async revokeLinkedAccount(staff: StaffProfile, accountId: string, reason: string, ip?: string) {
    return this.db.tx(async (tx) => {
      const q = await tx.query<{ id: string; tenant_id: string; name: string; is_active: boolean }>(
        `SELECT id, tenant_id, name, is_active FROM bank_accounts WHERE id = $1 FOR UPDATE`,
        [accountId],
      );
      const row = q.rows[0];
      if (!row) throw fail('NOT_FOUND', 404, 'Linked bank account not found.');
      if (!row.is_active) throw fail('INVALID_STATE', 409, 'Bank account is already inactive.');

      await tx.query(
        `UPDATE bank_accounts SET is_active = false, updated_at = now() WHERE id = $1`,
        [accountId],
      );

      await this.audit.record(tx, staff, {
        action: 'linked_account.revoked',
        entityType: 'bank_account',
        entityId: accountId,
        summary: `Revoked linked bank account "${row.name}" for tenant ${row.tenant_id}. Reason: ${reason}`,
        ip,
      });

      return { id: accountId, isActive: false };
    });
  }

  private async queryCustomers(
    tx: Parameters<Parameters<PlatformDbService['tx']>[0]>[0],
    filters: { tenantId?: string; status?: string; search?: string },
    page: Page,
  ) {
    const tenantId = filters.tenantId || null;
    const active =
      filters.status === 'active' ? true : filters.status === 'inactive' ? false : null;
    const search = filters.search?.trim() ? `%${filters.search.trim()}%` : null;

    const { rows } = await tx.query<{
      id: string;
      tenant_id: string;
      company_name: string;
      name: string;
      contact_person: string | null;
      email: string | null;
      phone: string | null;
      tax_id: string | null;
      credit_limit: string | null;
      is_active: boolean;
      invoice_count: number;
      total_invoiced_kobo: string;
      total_paid_kobo: string;
    }>(
      `SELECT count(*) OVER()::int AS total_count, c.id, c.tenant_id, t.name AS company_name, c.name, c.contact_person,
              c.email, c.phone, c.tax_id, c.credit_limit::text, c.is_active,
              COALESCE((SELECT COUNT(*)::int FROM sales_invoices si WHERE si.contact_id = c.id AND si.status <> 'cancelled'), 0) AS invoice_count,
              COALESCE((SELECT SUM(si.total) FROM sales_invoices si WHERE si.contact_id = c.id AND si.status = 'issued'), 0)::text AS total_invoiced_kobo,
              COALESCE((SELECT SUM(a.amount) FROM allocations a WHERE a.contact_id = c.id), 0)::text AS total_paid_kobo
         FROM contacts c
         JOIN tenants t ON t.id = c.tenant_id
        WHERE c.is_customer = true
          AND ($1::uuid IS NULL OR c.tenant_id = $1)
          AND ($2::boolean IS NULL OR c.is_active = $2)
          AND ($3::text IS NULL OR c.name ILIKE $3 OR c.email ILIKE $3 OR t.name ILIKE $3)
        ORDER BY c.created_at DESC
        ${pageSql(page)}`,
      [tenantId, active, search],
    );

    const total = rows.length ? Number((rows[0] as { total_count?: unknown }).total_count) : 0;
    const list = rows.map((r) => {
      const inv = BigInt(r.total_invoiced_kobo);
      const paid = BigInt(r.total_paid_kobo);
      const outstanding = inv > paid ? inv - paid : 0n;
      return {
        id: r.id,
        tenantId: r.tenant_id,
        companyName: r.company_name,
        name: r.name,
        contactPerson: r.contact_person,
        email: r.email,
        phone: r.phone,
        taxId: r.tax_id,
        creditLimitKobo: r.credit_limit,
        isActive: r.is_active,
        invoiceCount: r.invoice_count,
        totalInvoicedKobo: r.total_invoiced_kobo,
        outstandingKobo: outstanding.toString(),
      };
    });
    return { list, total };
  }

  async listCustomers(
    filters: { tenantId?: string; status?: string; search?: string },
    page: Page = { limit: 50, offset: 0 },
  ) {
    return this.db.tx(async (tx) => {
      const r = await this.queryCustomers(tx, filters, page);
      return { customers: r.list, total: r.total, ...page };
    });
  }

  async exportCustomersCsv(
    staff: StaffProfile,
    filters: { tenantId?: string; status?: string; search?: string },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      // the export takes everything (up to the export cap), not one screen's worth
      const { list } = await this.queryCustomers(tx, filters, {
        limit: CUSTOMER_EXPORT_MAX,
        offset: 0,
      });
      await this.audit.record(tx, staff, {
        action: 'customers.exported',
        entityType: 'customer_directory',
        summary: `Exported ${list.length} cross-tenant customers to CSV.`,
        ip,
      });

      const header = [
        'Customer ID',
        'Company',
        'Name',
        'Contact Person',
        'Email',
        'Phone',
        'Credit Limit (kobo)',
        'Invoices',
        'Total Invoiced (kobo)',
        'Outstanding (kobo)',
        'Status',
      ].join(',');

      const lines = list.map((c) =>
        [
          csvCell(c.id),
          csvCell(c.companyName),
          csvCell(c.name),
          csvCell(c.contactPerson),
          csvCell(c.email),
          csvCell(c.phone),
          csvCell(c.creditLimitKobo),
          csvCell(c.invoiceCount),
          csvCell(c.totalInvoicedKobo),
          csvCell(c.outstandingKobo),
          csvCell(c.isActive ? 'active' : 'inactive'),
        ].join(','),
      );

      return [header, ...lines].join('\n');
    });
  }

  async getTenantInvoices(
    staff: StaffProfile,
    filters: { tenantId?: string; interval?: string; status?: string },
    ip?: string,
  ) {
    const interval = filters.interval ?? 'all';
    const sinceSql =
      interval === 'today'
        ? 'current_date'
        : interval === 'week'
          ? "current_date - INTERVAL '7 days'"
          : interval === 'month'
            ? "date_trunc('month', current_date)::date"
            : interval === 'year'
              ? "date_trunc('year', current_date)::date"
              : 'NULL::date';

    const status = filters.status && filters.status !== 'all' ? filters.status : null;

    return this.db.tx(async (tx) => {
      const salesRes = await tx.query<{
        id: string;
        tenant_id: string;
        company_name: string;
        number: string | null;
        customer_name: string;
        issue_date: string;
        due_date: string;
        status: string;
        total: string;
        paid: string;
      }>(
        `SELECT si.id, si.tenant_id, t.name AS company_name, si.number,
                c.name AS customer_name, si.issue_date::text, si.due_date::text,
                si.status, si.total::text,
                COALESCE((SELECT SUM(a.amount) FROM allocations a WHERE a.invoice_id = si.id), 0)::text AS paid
           FROM sales_invoices si
           JOIN tenants t ON t.id = si.tenant_id
           JOIN contacts c ON c.id = si.contact_id
          WHERE ($1::uuid IS NULL OR si.tenant_id = $1)
            AND (${sinceSql} IS NULL OR si.issue_date >= ${sinceSql})
            AND ($2::text IS NULL OR si.status = $2)
          ORDER BY si.issue_date DESC, si.created_at DESC
          LIMIT 100`,
        [filters.tenantId ?? null, status],
      );

      const billsRes = await tx.query<{
        id: string;
        tenant_id: string;
        company_name: string;
        number: string | null;
        supplier_name: string;
        bill_date: string;
        due_date: string;
        status: string;
        total: string;
        paid: string;
      }>(
        `SELECT b.id, b.tenant_id, t.name AS company_name, b.number,
                c.name AS supplier_name, b.bill_date::text, b.due_date::text,
                b.status, b.total::text,
                COALESCE((SELECT SUM(pa.amount) FROM payables_allocations pa WHERE pa.bill_id = b.id), 0)::text AS paid
           FROM bills b
           JOIN tenants t ON t.id = b.tenant_id
           JOIN contacts c ON c.id = b.contact_id
          WHERE ($1::uuid IS NULL OR b.tenant_id = $1)
            AND (${sinceSql} IS NULL OR b.bill_date >= ${sinceSql})
            AND ($2::text IS NULL OR b.status = $2)
          ORDER BY b.bill_date DESC, b.created_at DESC
          LIMIT 100`,
        [filters.tenantId ?? null, status],
      );

      let receivables = 0n;
      for (const r of salesRes.rows) {
        if (r.status === 'issued') receivables += BigInt(r.total);
      }
      let payables = 0n;
      for (const r of billsRes.rows) {
        if (r.status === 'posted') payables += BigInt(r.total);
      }

      await this.audit.record(tx, staff, {
        action: 'finance.tenant_invoices_viewed',
        entityType: filters.tenantId ? 'company' : 'platform',
        entityId: filters.tenantId,
        summary: `Viewed read-only tenant sales (${salesRes.rowCount}) & purchase (${billsRes.rowCount}) invoices.`,
        ip,
      });

      return {
        readOnly: true,
        notice: 'Tenant operational financial figures (not Mtech SaaS subscription revenue).',
        summary: {
          salesCount: salesRes.rows.length,
          purchaseCount: billsRes.rows.length,
          receivablesKobo: receivables.toString(),
          payablesKobo: payables.toString(),
        },
        salesInvoices: salesRes.rows,
        purchaseInvoices: billsRes.rows,
      };
    });
  }

  async listZakahFoundations() {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT f.id, f.name, f.registration_no, f.email, f.phone, f.bank_name, f.bank_account_no,
                f.bank_account_name, f.status, f.created_at::text, f.focus, f.description, f.location, f.website,
                f.is_featured, f.featured_at::text, f.approved_at::text, f.organisation_tenant_id AS tenant_id, t.name AS organisation_name
           FROM zakah_foundations f
           LEFT JOIN tenants t ON t.id = f.organisation_tenant_id
          ORDER BY f.is_featured DESC, f.name ASC`,
      );
      return { foundations: rows };
    });
  }

  async createZakahFoundation(
    staff: StaffProfile,
    input: {
      name: string;
      registrationNo?: string;
      email?: string;
      phone?: string;
      bankName: string;
      bankAccountNo: string;
      bankAccountName: string;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const ins = await tx.query<{ id: string }>(
        `INSERT INTO zakah_foundations (name, registration_no, email, phone, bank_name, bank_account_no, bank_account_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          input.name.trim(),
          input.registrationNo?.trim() || null,
          input.email?.trim() || null,
          input.phone?.trim() || null,
          input.bankName.trim(),
          input.bankAccountNo.trim(),
          input.bankAccountName.trim(),
        ],
      );
      await this.audit.record(tx, staff, {
        action: 'zakah_foundation.created',
        entityType: 'zakah_foundation',
        entityId: ins.rows[0]!.id,
        summary: `Added Zakah foundation "${input.name.trim()}".`,
        ip,
      });
      return { id: ins.rows[0]!.id };
    });
  }

  async updateZakahFoundation(
    staff: StaffProfile,
    id: string,
    input: {
      status?: 'active' | 'inactive';
      bankAccountNo?: string;
      bankName?: string;
      isFeatured?: boolean;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const r = await tx.query(
        `UPDATE zakah_foundations
            SET status = COALESCE($2, status),
                bank_account_no = COALESCE($3, bank_account_no),
                bank_name = COALESCE($4, bank_name),
                is_featured = COALESCE($5, is_featured),
                featured_at = CASE WHEN $5::boolean IS TRUE AND NOT is_featured THEN now()
                                   WHEN $5::boolean IS FALSE THEN NULL
                                   ELSE featured_at END
          WHERE id = $1 RETURNING id`,
        [
          id,
          input.status ?? null,
          input.bankAccountNo?.trim() ?? null,
          input.bankName?.trim() ?? null,
          input.isFeatured ?? null,
        ],
      );
      if (r.rowCount === 0) throw fail('NOT_FOUND', 404, 'Zakah foundation not found.');
      await this.audit.record(tx, staff, {
        action: 'zakah_foundation.updated',
        entityType: 'zakah_foundation',
        entityId: id,
        summary: `Updated Zakah foundation ${id}.`,
        ip,
      });
      return { ok: true };
    });
  }

  /** Accreditation and feature requests from Zakah & Waqf organisations, open ones first. */
  async listFoundationRequests(status?: string) {
    const st = status && status !== 'all' ? status : null;
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT r.id, r.tenant_id, t.name AS organisation_name, r.kind, r.status, r.details, r.note,
                r.decision_note, r.created_at::text, r.reviewed_at::text,
                f.id AS foundation_id, f.status AS foundation_status, f.is_featured
           FROM foundation_listing_requests r
           JOIN tenants t ON t.id = r.tenant_id
           LEFT JOIN zakah_foundations f ON f.organisation_tenant_id = r.tenant_id
          WHERE ($1::text IS NULL OR r.status = $1)
          ORDER BY (r.status = 'pending') DESC, r.created_at DESC
          LIMIT 200`,
        [st],
      );
      return { requests: rows };
    });
  }

  /**
   * Approving accreditation lists the organisation (or refreshes its listing) with the details it sent; approving
   * a feature request features its listing. Declining changes nothing but the request.
   */
  async decideFoundationRequest(
    staff: StaffProfile,
    id: string,
    input: { decision: 'approved' | 'declined'; note?: string },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const req = (
        await tx.query<{
          id: string;
          tenant_id: string;
          kind: 'accreditation' | 'feature';
          status: string;
          details: Record<string, string | undefined>;
        }>(
          `SELECT id, tenant_id, kind, status, details FROM foundation_listing_requests WHERE id = $1 FOR UPDATE`,
          [id],
        )
      ).rows[0];
      if (!req) throw fail('NOT_FOUND', 404, 'Request not found.');
      if (req.status !== 'pending')
        throw fail('INVALID_STATE', 409, `This request is already ${req.status}.`);

      let foundationId: string | null = null;
      if (input.decision === 'approved') {
        if (req.kind === 'accreditation') {
          const d = req.details;
          if (!d.name || !d.bankName || !d.bankAccountNo || !d.bankAccountName)
            throw fail('INVALID_REQUEST', 422, 'The request is missing its name or bank details.');
          const vals = [
            d.name,
            d.registrationNo ?? null,
            d.email ?? null,
            d.phone ?? null,
            d.bankName,
            d.bankAccountNo,
            d.bankAccountName,
            d.focus ?? 'zakah',
            d.description ?? null,
            d.location ?? null,
            d.website ?? null,
            staff.id,
            req.tenant_id,
          ];
          const up = await tx.query<{ id: string }>(
            `UPDATE zakah_foundations
                SET name=$1, registration_no=$2, email=$3, phone=$4, bank_name=$5, bank_account_no=$6,
                    bank_account_name=$7, focus=$8, description=$9, location=$10, website=$11,
                    status='active', approved_at=now(), approved_by=$12
              WHERE organisation_tenant_id=$13 RETURNING id`,
            vals,
          );
          foundationId =
            up.rows[0]?.id ??
            (
              await tx.query<{ id: string }>(
                `INSERT INTO zakah_foundations
                   (name, registration_no, email, phone, bank_name, bank_account_no, bank_account_name, focus,
                    description, location, website, status, approved_at, approved_by, organisation_tenant_id)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'active',now(),$12,$13) RETURNING id`,
                vals,
              )
            ).rows[0]!.id;
        } else {
          const f = await tx.query<{ id: string }>(
            `UPDATE zakah_foundations
                SET is_featured = true, featured_at = COALESCE(featured_at, now())
              WHERE organisation_tenant_id = $1 AND status = 'active' RETURNING id`,
            [req.tenant_id],
          );
          if (!f.rowCount)
            throw fail(
              'NOT_ACCREDITED',
              409,
              'This organisation is not an active accredited foundation, so it cannot be featured.',
            );
          foundationId = f.rows[0]!.id;
        }
      }

      await tx.query(
        `UPDATE foundation_listing_requests
            SET status=$2, decision_note=$3, reviewed_by=$4, reviewed_at=now(), updated_at=now()
          WHERE id=$1`,
        [id, input.decision, input.note?.trim() || null, staff.id],
      );
      await this.audit.record(tx, staff, {
        action: `foundation_${req.kind}.${input.decision}`,
        entityType: 'foundation_listing_request',
        entityId: id,
        summary: `${input.decision === 'approved' ? 'Approved' : 'Declined'} ${req.kind} request ${id}.`,
        ip,
      });
      return { id, status: input.decision, foundationId };
    });
  }

  async listZakahRemittances(
    filters: { status?: string; method?: string; search?: string },
    page: Page = { limit: 50, offset: 0 },
  ) {
    const status = filters.status && filters.status !== 'all' ? filters.status : null;
    const method = filters.method && filters.method !== 'all' ? filters.method : null;
    const search = filters.search?.trim() ? `%${filters.search.trim()}%` : null;

    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        tenant_id: string;
        company_name: string;
        assessment_no: string;
        foundation_id: string;
        foundation_name: string;
        amount_kobo: string;
        zakah_due_kobo: string;
        method: string;
        payment_date: string;
        hijri_year: number;
        evidence_reference: string | null;
        status: string;
        decision_note: string | null;
        created_at: string;
      }>(
        `SELECT count(*) OVER()::int AS total_count, r.id, r.tenant_id, t.name AS company_name, r.assessment_no,
                r.foundation_id, f.name AS foundation_name, r.amount_kobo::text,
                r.zakah_due_kobo::text, r.method, r.payment_date::text, r.hijri_year,
                r.evidence_reference, r.status, r.decision_note, r.created_at::text
           FROM zakah_remittances r
           JOIN tenants t ON t.id = r.tenant_id
           JOIN zakah_foundations f ON f.id = r.foundation_id
          WHERE ($1::text IS NULL OR r.status = $1)
            AND ($2::text IS NULL OR r.method = $2)
            AND ($3::text IS NULL OR t.name ILIKE $3 OR r.assessment_no ILIKE $3 OR f.name ILIKE $3)
          ORDER BY r.created_at DESC
          ${pageSql(page)}`,
        [status, method, search],
      );

      // the summary covers every remittance that matches, not just the page on screen
      const sum = (
        await tx.query<{ n: number; total: string; approved: string; pending: number }>(
          `SELECT count(*)::int AS n, COALESCE(sum(r.amount_kobo), 0)::text AS total,
                  COALESCE(sum(r.amount_kobo) FILTER (WHERE r.status = 'approved'), 0)::text AS approved,
                  count(*) FILTER (WHERE r.status IN ('pending', 'paid_awaiting_approval'))::int AS pending
             FROM zakah_remittances r
             JOIN tenants t ON t.id = r.tenant_id
             JOIN zakah_foundations f ON f.id = r.foundation_id
            WHERE ($1::text IS NULL OR r.status = $1)
              AND ($2::text IS NULL OR r.method = $2)
              AND ($3::text IS NULL OR t.name ILIKE $3 OR r.assessment_no ILIKE $3 OR f.name ILIKE $3)`,
          [status, method, search],
        )
      ).rows[0]!;

      return {
        summary: {
          totalRecords: sum.n,
          totalAmountKobo: sum.total,
          approvedAmountKobo: sum.approved,
          pendingCount: sum.pending,
        },
        remittances: rows.map((r) => {
          const { total_count: _t, ...rest } = r as typeof r & { total_count?: number };
          return rest;
        }),
        total: sum.n,
        ...page,
      };
    });
  }

  async decideZakahRemittance(
    staff: StaffProfile,
    id: string,
    input: { decision: 'approved' | 'rejected'; decisionNote?: string },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const q = await tx.query<{
        id: string;
        status: string;
        method: string;
        evidence_reference: string | null;
        assessment_no: string;
      }>(
        `SELECT id, status, method, evidence_reference, assessment_no FROM zakah_remittances WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const row = q.rows[0];
      if (!row) throw fail('NOT_FOUND', 404, 'Zakah remittance not found.');
      if (row.status === 'approved' || row.status === 'rejected') {
        throw fail('INVALID_STATE', 409, `Remittance is already ${row.status}.`);
      }
      if (
        input.decision === 'approved' &&
        row.method !== 'cash' &&
        !row.evidence_reference?.trim()
      ) {
        throw fail(
          'EVIDENCE_REQUIRED',
          409,
          'Non-cash remittances require an evidence or payment reference before approval.',
        );
      }

      await tx.query(
        `UPDATE zakah_remittances
            SET status = $2, decision_note = $3, approved_by = $4, approved_at = now(), updated_at = now()
          WHERE id = $1`,
        [id, input.decision, input.decisionNote?.trim() || null, staff.id],
      );

      await this.audit.record(tx, staff, {
        action: `zakah_remittance.${input.decision}`,
        entityType: 'zakah_remittance',
        entityId: id,
        summary: `${input.decision} Zakah remittance (${row.assessment_no}).`,
        ip,
      });

      return { id, status: input.decision };
    });
  }

  async listTakafulAdmin() {
    return this.db.tx(async (tx) => {
      const providers = (
        await tx.query(
          `SELECT id, name, license_no, contact_email, contact_phone, website, status, created_at::text
             FROM takaful_providers ORDER BY name ASC`,
        )
      ).rows;
      const policies = (
        await tx.query(
          `SELECT tp.id, tp.tenant_id, t.name AS company_name, p.name AS provider_name,
                  tp.policy_no, tp.programme_name, tp.coverage_type,
                  tp.contribution_kobo::text, tp.coverage_amount_kobo::text,
                  tp.start_date::text, tp.end_date::text, tp.status
             FROM takaful_policies tp
             JOIN tenants t ON t.id = tp.tenant_id
             JOIN takaful_providers p ON p.id = tp.provider_id
            ORDER BY tp.created_at DESC LIMIT 200`,
        )
      ).rows;
      return { providers, policies };
    });
  }

  async createTakafulProvider(
    staff: StaffProfile,
    input: {
      name: string;
      licenseNo?: string;
      contactEmail?: string;
      contactPhone?: string;
      website?: string;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const ins = await tx.query<{ id: string }>(
        `INSERT INTO takaful_providers (name, license_no, contact_email, contact_phone, website)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [
          input.name.trim(),
          input.licenseNo?.trim() || null,
          input.contactEmail?.trim() || null,
          input.contactPhone?.trim() || null,
          input.website?.trim() || null,
        ],
      );
      await this.audit.record(tx, staff, {
        action: 'takaful_provider.created',
        entityType: 'takaful_provider',
        entityId: ins.rows[0]!.id,
        summary: `Added Takaful provider "${input.name.trim()}".`,
        ip,
      });
      return { id: ins.rows[0]!.id };
    });
  }

  async updateTakafulProvider(
    staff: StaffProfile,
    id: string,
    input: { status: 'active' | 'inactive' },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const r = await tx.query(
        `UPDATE takaful_providers SET status = $2 WHERE id = $1 RETURNING id`,
        [id, input.status],
      );
      if (r.rowCount === 0) throw fail('NOT_FOUND', 404, 'Takaful provider not found.');
      await this.audit.record(tx, staff, {
        action: 'takaful_provider.updated',
        entityType: 'takaful_provider',
        entityId: id,
        summary: `Updated Takaful provider ${id} -> ${input.status}.`,
        ip,
      });
      return { ok: true };
    });
  }
}

/** Partners a business can still be credited to: not suspended, terminated or removed. */
const CREDITABLE = `status = 'active' AND lifecycle_status <> 'terminated' AND archived_at IS NULL
           AND onboarding_stage <> 'rejected'`;

async function creditablePartner(tx: PTx, code: string) {
  const r = await tx.query<{ name: string; referral_code: string }>(
    `SELECT name, referral_code FROM platform_agents
      WHERE UPPER(referral_code) = UPPER($1) AND ${CREDITABLE}`,
    [code.trim()],
  );
  return r.rows[0] ?? null;
}
