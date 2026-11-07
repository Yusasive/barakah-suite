import { randomUUID } from 'node:crypto';
import type { PostingRequest } from '../src/core/ledger/domain/posting.js';
import type { Tx } from '../src/db/db.service.js';

export interface Seed {
  tenantId: string;
  acc: Record<string, string>; // code -> account id
  periods: { oct: string; nov: string; dec: string };
}

/** A tenant with a small chart of accounts, mappings, and three monthly periods (October closed). */
export async function seedTenant(tx: Tx, name = 'Test Tenant'): Promise<Seed> {
  const tenantId = randomUUID();
  await tx.query('SELECT set_config($1,$2,true)', ['app.tenant_id', tenantId]);
  await tx.query('INSERT INTO tenants (id, name) VALUES ($1,$2)', [tenantId, name]);
  const defs: Array<[string, string, string, boolean]> = [
    ['1000', 'Cash', 'asset', true],
    ['1200', 'Accounts receivable', 'asset', true],
    ['2300', 'VAT output', 'liability', true],
    ['4000', 'Sales', 'income', true],
    ['5000', 'Cost of goods sold', 'expense', true],
    ['9999', 'Retired account', 'expense', false],
  ];
  const acc: Record<string, string> = {};
  for (const [code, n, type, active] of defs) {
    acc[code] = randomUUID();
    await tx.query(
      `INSERT INTO accounts (id, tenant_id, code, name, type, is_active) VALUES ($1,$2,$3,$4,$5,$6)`,
      [acc[code], tenantId, code, n, type, active],
    );
  }
  for (const [key, code] of [
    ['AR_CONTROL', '1200'],
    ['SALES_REVENUE', '4000'],
    ['VAT_OUTPUT', '2300'],
  ] as const) {
    await tx.query('INSERT INTO account_mappings (tenant_id, key, account_id) VALUES ($1,$2,$3)', [
      tenantId,
      key,
      acc[code],
    ]);
  }
  const periods = { oct: randomUUID(), nov: randomUUID(), dec: randomUUID() };
  const rows: Array<[string, string, string, string, string]> = [
    [periods.oct, 'October 2026', '2026-10-01', '2026-10-31', 'closed'],
    [periods.nov, 'November 2026', '2026-11-01', '2026-11-30', 'open'],
    [periods.dec, 'December 2026', '2026-12-01', '2026-12-31', 'open'],
  ];
  for (const [id, n, s, e, st] of rows) {
    await tx.query(
      `INSERT INTO fiscal_periods (id, tenant_id, name, start_date, end_date, status) VALUES ($1,$2,$3,$4,$5,$6)`,
      [id, tenantId, n, s, e, st],
    );
  }
  return { tenantId, acc, periods };
}

export const sale = (
  over: Partial<{ entryDate: string; sourceId: string; amount: bigint }> = {},
) => {
  const amount = over.amount ?? 10_750n;
  return {
    entryDate: over.entryDate ?? '2026-11-07',
    sourceType: 'sales_invoice',
    sourceId: over.sourceId ?? randomUUID(),
    currency: 'NGN',
    lines: [
      { accountKey: 'AR_CONTROL', debit: amount },
      { accountKey: 'SALES_REVENUE', credit: (amount * 100n) / 107n },
      { accountKey: 'VAT_OUTPUT', credit: amount - (amount * 100n) / 107n },
    ],
  };
};
