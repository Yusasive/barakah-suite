import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { DbService } from '../db/db.service.js';
import {
  bad,
  empty,
  finish,
  IMPORT_MAX_ROWS,
  type ImportResult,
  readTable,
} from './imports.logic.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

function maskAccountNumber(n: string | null): string | null {
  if (!n) return null;
  if (n.length <= 4) return '****';
  return `${'*'.repeat(n.length - 4)}${n.slice(-4)}`;
}

const DEFAULT_NIGERIAN_TAXES = [
  {
    code: 'VAT-NG-75',
    name: 'Nigeria Standard VAT (7.5%)',
    taxType: 'vat',
    rateBps: 750,
    isDefault: true,
  },
  {
    code: 'WHT-NG-05',
    name: 'Withholding Tax - Goods & General (5%)',
    taxType: 'wht',
    rateBps: 500,
    isDefault: false,
  },
  {
    code: 'WHT-NG-10',
    name: 'Withholding Tax - Professional Services (10%)',
    taxType: 'wht',
    rateBps: 1000,
    isDefault: false,
  },
  {
    code: 'EXEMPT-00',
    name: 'Zero-Rated / Exempt (0%)',
    taxType: 'other',
    rateBps: 0,
    isDefault: false,
  },
] as const;

@Injectable()
export class AccountingExtrasService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // ---- Suppliers Bank Accounts --------------------------------------------

  async listSupplierBankAccounts(tenantId: string, contactId?: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT sba.id, sba.contact_id, c.name AS supplier_name, sba.bank_name, sba.account_name,
                sba.account_number, sba.bank_code, sba.is_verified, sba.is_preferred, sba.status,
                sba.created_at::text
           FROM supplier_bank_accounts sba
           JOIN contacts c ON c.tenant_id = sba.tenant_id AND c.id = sba.contact_id
          WHERE ($1::uuid IS NULL OR sba.contact_id = $1)
          ORDER BY sba.is_preferred DESC, sba.created_at DESC`,
        [contactId ?? null],
      );
      return {
        accounts: rows.map((r) => ({
          id: r.id,
          contactId: r.contact_id,
          supplierName: r.supplier_name,
          bankName: r.bank_name,
          accountName: r.account_name,
          maskedAccountNumber: maskAccountNumber(r.account_number as string),
          bankCode: r.bank_code,
          isVerified: r.is_verified,
          isPreferred: r.is_preferred,
          status: r.status,
          createdAt: r.created_at,
        })),
      };
    });
  }

  async createSupplierBankAccount(
    tenantId: string,
    userId: string,
    input: {
      contactId: string;
      bankName: string;
      accountName: string;
      accountNumber: string;
      bankCode?: string;
      isPreferred?: boolean;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows: sup } = await tx.query(
        `SELECT id, name, is_supplier FROM contacts WHERE id = $1`,
        [input.contactId],
      );
      if (!sup.length) throw fail('SUPPLIER_NOT_FOUND', 404, 'Supplier contact not found');
      if (!sup[0].is_supplier)
        throw fail('NOT_A_SUPPLIER', 400, 'Selected contact is not flagged as a supplier');

      if (input.isPreferred) {
        await tx.query(
          `UPDATE supplier_bank_accounts SET is_preferred = false WHERE contact_id = $1`,
          [input.contactId],
        );
      }

      const id = randomUUID();
      await tx.query(
        `INSERT INTO supplier_bank_accounts
           (id, tenant_id, contact_id, bank_name, account_name, account_number, bank_code, is_preferred, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          id,
          tenantId,
          input.contactId,
          input.bankName,
          input.accountName,
          input.accountNumber,
          input.bankCode ?? null,
          input.isPreferred ?? false,
          userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'supplier_bank.created',
        category: 'financial',
        entityType: 'supplier_bank_account',
        entityId: id,
        summary: `Added bank account for ${sup[0].name} (${input.bankName} ${maskAccountNumber(input.accountNumber)})`,
        changes: {
          bankName: input.bankName,
          accountNumber: maskAccountNumber(input.accountNumber),
        },
      });
      return {
        id,
        contactId: input.contactId,
        supplierName: sup[0].name,
        bankName: input.bankName,
        accountName: input.accountName,
        maskedAccountNumber: maskAccountNumber(input.accountNumber),
        isVerified: false,
        isPreferred: input.isPreferred ?? false,
        status: 'active',
      };
    });
  }

  async importSupplierBankAccounts(
    tenantId: string,
    userId: string,
    csv: string,
    commit: boolean,
  ): Promise<ImportResult> {
    const cols = {
      supplier: ['Supplier', 'Supplier name', 'Vendor'],
      bank: ['Bank', 'Bank name'],
      accountName: ['Account name', 'Account holder', 'Beneficiary'],
      accountNumber: ['Account number', 'Account no', 'NUBAN'],
      bankCode: ['Bank code', 'Sort code'],
      preferred: ['Preferred', 'Default', 'Is preferred'],
    };
    let t: ReturnType<typeof readTable<typeof cols>>;
    try {
      t = readTable(csv, cols, ['supplier', 'bank', 'accountName', 'accountNumber']);
    } catch (e) {
      throw bad(e);
    }
    if (t.rows.length > IMPORT_MAX_ROWS) {
      throw bad(
        new RangeError(
          `The file has ${t.rows.length} rows. Import up to ${IMPORT_MAX_ROWS} at a time`,
        ),
      );
    }

    const lookups = await this.db.forTenant(tenantId, async (tx) => {
      const supRows = (
        await tx.query(
          `SELECT id, lower(btrim(name)) AS n FROM contacts WHERE is_supplier AND is_active`,
        )
      ).rows;
      const suppliers = new Map<string, string>();
      for (const r of supRows) {
        const k = r.n as string;
        suppliers.set(k, suppliers.has(k) ? 'many' : (r.id as string));
      }
      const existing = new Set(
        (
          await tx.query(
            `SELECT contact_id, regexp_replace(btrim(account_number), '\\s+', '', 'g') AS acct
               FROM supplier_bank_accounts`,
          )
        ).rows.map((r) => `${r.contact_id as string}:${r.acct as string}`),
      );
      return { suppliers, existing };
    });

    const out = empty();
    out.ignoredColumns = t.ignored;
    const seen = new Set<string>();
    const ready: Array<{
      line: number;
      contactId: string;
      bankName: string;
      accountName: string;
      accountNumber: string;
      bankCode?: string;
      isPreferred: boolean;
    }> = [];

    for (const r of t.rows) {
      const problems: string[] = [];
      const supName = r.get('supplier').trim();
      const bankName = r.get('bank').trim();
      const accountName = r.get('accountName').trim();
      const accountNumber = r.get('accountNumber').replace(/\s+/g, '');
      const bankCode = r.get('bankCode').trim();
      const prefRaw = r.get('preferred').trim().toLowerCase();

      const sup = supName ? lookups.suppliers.get(supName.toLowerCase()) : undefined;
      if (!supName) problems.push('Supplier is required');
      else if (!sup)
        problems.push(`No active supplier is called "${supName}". Add or import them first`);
      else if (sup === 'many') problems.push(`More than one supplier is called "${supName}"`);

      if (!bankName) problems.push('Bank name is required');
      if (!accountName) problems.push('Account name is required');
      if (!accountNumber || accountNumber.length < 6 || accountNumber.length > 30) {
        problems.push('Account number must be 6 to 30 characters');
      }

      const isPreferred = ['yes', 'true', '1', 'y'].includes(prefRaw);
      const key = sup && sup !== 'many' && accountNumber ? `${sup}:${accountNumber}` : '';
      if (key && seen.has(key))
        problems.push('This supplier account number appears twice in the file');
      if (key) seen.add(key);

      const dup = Boolean(key) && lookups.existing.has(key);
      const status = problems.length ? 'invalid' : dup ? 'duplicate' : 'ok';
      out.rows.push({
        line: r.line,
        label:
          `${supName || '(no supplier)'} · ${bankName || '(no bank)'} ${maskAccountNumber(accountNumber) ?? ''}`.trim(),
        status,
        reason: problems.length
          ? problems.join('; ')
          : dup
            ? 'Account already saved for this supplier'
            : null,
      });
      if (status === 'ok') {
        ready.push({
          line: r.line,
          contactId: sup!,
          bankName: bankName.slice(0, 120),
          accountName: accountName.slice(0, 160),
          accountNumber,
          ...(bankCode ? { bankCode: bankCode.slice(0, 20) } : {}),
          isPreferred,
        });
      }
    }

    if (commit) {
      out.committed = true;
      for (const item of ready) {
        try {
          const made = await this.createSupplierBankAccount(tenantId, userId, {
            contactId: item.contactId,
            bankName: item.bankName,
            accountName: item.accountName,
            accountNumber: item.accountNumber,
            bankCode: item.bankCode,
            isPreferred: item.isPreferred,
          });
          out.results.push({ ref: `line ${item.line}`, id: made.id, number: null });
        } catch (e) {
          out.results.push({
            ref: `line ${item.line}`,
            error: e instanceof Error ? e.message : 'Could not save bank account',
          });
        }
      }
    }

    return finish(out);
  }

  async updateSupplierBankAccount(
    tenantId: string,
    id: string,
    input: { isVerified?: boolean; isPreferred?: boolean; status?: 'active' | 'inactive' },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, contact_id, bank_name, account_number FROM supplier_bank_accounts WHERE id = $1`,
        [id],
      );
      if (!rows.length)
        throw fail('BANK_ACCOUNT_NOT_FOUND', 404, 'Supplier bank account not found');
      if (input.isPreferred) {
        await tx.query(
          `UPDATE supplier_bank_accounts SET is_preferred = false WHERE contact_id = $1 AND id <> $2`,
          [rows[0].contact_id, id],
        );
      }
      await tx.query(
        `UPDATE supplier_bank_accounts
            SET is_verified = COALESCE($2, is_verified),
                is_preferred = COALESCE($3, is_preferred),
                status = COALESCE($4, status),
                updated_at = now()
          WHERE id = $1`,
        [id, input.isVerified ?? null, input.isPreferred ?? null, input.status ?? null],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'supplier_bank.updated',
        category: 'financial',
        entityType: 'supplier_bank_account',
        entityId: id,
        summary: `Updated supplier bank account (${rows[0].bank_name} ${maskAccountNumber(rows[0].account_number)})`,
        changes: input,
      });
      return { id, updated: true };
    });
  }

  // ---- Fiscal Years / Periods ---------------------------------------------

  async listFiscalPeriods(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, name, start_date::text, end_date::text, status, closed_at::text, closed_by
           FROM fiscal_periods
          ORDER BY start_date DESC`,
      );
      return { periods: rows };
    });
  }

  async createFiscalPeriod(
    tenantId: string,
    input: { name: string; startDate: string; endDate: string },
  ) {
    if (input.endDate < input.startDate) {
      throw fail('INVALID_PERIOD', 400, 'End date must be on or after start date');
    }
    try {
      return await this.db.forTenant(tenantId, async (tx) => {
        const id = randomUUID();
        await tx.query(
          `INSERT INTO fiscal_periods (id, tenant_id, name, start_date, end_date, status)
           VALUES ($1, $2, $3, $4, $5, 'open')`,
          [id, tenantId, input.name, input.startDate, input.endDate],
        );
        await this.audit.record(tx, {
          module: 'accounting',
          action: 'fiscal_period.created',
          category: 'financial',
          entityType: 'fiscal_period',
          entityId: id,
          summary: `Opened fiscal period ${input.name} (${input.startDate} to ${input.endDate})`,
        });
        return {
          id,
          name: input.name,
          start_date: input.startDate,
          end_date: input.endDate,
          status: 'open',
        };
      });
    } catch (err: unknown) {
      const pgCode = (err as { code?: string } | null)?.code;
      if (pgCode === '23P01') {
        throw fail(
          'OVERLAPPING_PERIOD',
          409,
          'Fiscal period dates overlap with an existing period',
        );
      }
      throw err;
    }
  }

  async setFiscalPeriodStatus(
    tenantId: string,
    userId: string,
    id: string,
    status: 'open' | 'closed',
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `UPDATE fiscal_periods
            SET status = $2,
                closed_at = CASE WHEN $2 = 'closed' THEN now() ELSE NULL END,
                closed_by = CASE WHEN $2 = 'closed' THEN $3::uuid ELSE NULL END
          WHERE id = $1
          RETURNING id, name, start_date::text, end_date::text, status, closed_at::text`,
        [id, status, userId],
      );
      if (!rows.length) throw fail('FISCAL_PERIOD_NOT_FOUND', 404, 'Fiscal period not found');
      await this.audit.record(tx, {
        module: 'accounting',
        action: status === 'closed' ? 'fiscal_period.closed' : 'fiscal_period.reopened',
        category: 'financial',
        entityType: 'fiscal_period',
        entityId: id,
        summary: `${status === 'closed' ? 'Closed' : 'Reopened'} fiscal period ${rows[0].name}`,
      });
      return rows[0];
    });
  }

  // ---- Tax Rates ----------------------------------------------------------

  async listTaxRates(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      let { rows } = await tx.query(
        `SELECT id, code, name, tax_type, rate_bps, is_default, is_active, created_at::text
           FROM tax_rates
          ORDER BY is_default DESC, code ASC`,
      );
      if (!rows.length) {
        for (const seed of DEFAULT_NIGERIAN_TAXES) {
          await tx.query(
            `INSERT INTO tax_rates (id, tenant_id, code, name, tax_type, rate_bps, is_default)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (tenant_id, code) DO NOTHING`,
            [
              randomUUID(),
              tenantId,
              seed.code,
              seed.name,
              seed.taxType,
              seed.rateBps,
              seed.isDefault,
            ],
          );
        }
        rows = (
          await tx.query(
            `SELECT id, code, name, tax_type, rate_bps, is_default, is_active, created_at::text
               FROM tax_rates
              ORDER BY is_default DESC, code ASC`,
          )
        ).rows;
      }
      return { taxRates: rows };
    });
  }

  async createTaxRate(
    tenantId: string,
    input: {
      code: string;
      name: string;
      taxType: 'vat' | 'wht' | 'cit' | 'edt' | 'other';
      rateBps: number;
      isDefault?: boolean;
    },
  ) {
    try {
      return await this.db.forTenant(tenantId, async (tx) => {
        if (input.isDefault) {
          await tx.query(`UPDATE tax_rates SET is_default = false WHERE tax_type = $1`, [
            input.taxType,
          ]);
        }
        const id = randomUUID();
        const { rows } = await tx.query(
          `INSERT INTO tax_rates (id, tenant_id, code, name, tax_type, rate_bps, is_default)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, code, name, tax_type, rate_bps, is_default, is_active, created_at::text`,
          [
            id,
            tenantId,
            input.code.toUpperCase(),
            input.name,
            input.taxType,
            input.rateBps,
            input.isDefault ?? false,
          ],
        );
        await this.audit.record(tx, {
          module: 'accounting',
          action: 'tax_rate.created',
          category: 'financial',
          entityType: 'tax_rate',
          entityId: id,
          summary: `Created tax rate ${input.code.toUpperCase()} (${(input.rateBps / 100).toFixed(2)}%)`,
        });
        return rows[0];
      });
    } catch (err: unknown) {
      if ((err as { code?: string } | null)?.code === '23505') {
        throw fail('DUPLICATE_TAX_CODE', 409, 'Tax code already exists');
      }
      throw err;
    }
  }

  async updateTaxRate(
    tenantId: string,
    id: string,
    input: { name?: string; rateBps?: number; isDefault?: boolean; isActive?: boolean },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows: existing } = await tx.query(
        `SELECT id, code, tax_type FROM tax_rates WHERE id = $1`,
        [id],
      );
      if (!existing.length) throw fail('TAX_RATE_NOT_FOUND', 404, 'Tax rate not found');
      if (input.isDefault) {
        await tx.query(`UPDATE tax_rates SET is_default = false WHERE tax_type = $1 AND id <> $2`, [
          existing[0].tax_type,
          id,
        ]);
      }
      const { rows } = await tx.query(
        `UPDATE tax_rates
            SET name = COALESCE($2, name),
                rate_bps = COALESCE($3, rate_bps),
                is_default = COALESCE($4, is_default),
                is_active = COALESCE($5, is_active),
                updated_at = now()
          WHERE id = $1
          RETURNING id, code, name, tax_type, rate_bps, is_default, is_active`,
        [
          id,
          input.name ?? null,
          input.rateBps ?? null,
          input.isDefault ?? null,
          input.isActive ?? null,
        ],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'tax_rate.updated',
        category: 'financial',
        entityType: 'tax_rate',
        entityId: id,
        summary: `Updated tax rate ${existing[0].code}`,
        changes: input,
      });
      return rows[0];
    });
  }
}
