import { randomUUID } from 'node:crypto';
import { DomainError } from '../common/domain-error.js';
import { currentContext } from '../common/request-context.js';
import type { Tx } from '../db/db.service.js';

export const fail = (code: string, status: number, msg: string) =>
  new DomainError(code, status, msg);

export const lagosDate = (d: Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(d);

export async function nextNumber(
  tx: Tx,
  tenantId: string,
  docType: string,
  defaultPrefix: string,
): Promise<string> {
  await tx.query(
    `INSERT INTO document_sequences (tenant_id, doc_type, scope, prefix) VALUES ($1,$2,'',$3) ON CONFLICT DO NOTHING`,
    [tenantId, docType, defaultPrefix],
  );
  const r = await tx.query(
    `UPDATE document_sequences SET next_value = next_value + 1 WHERE tenant_id=$1 AND doc_type=$2 AND scope='' RETURNING prefix, next_value - 1 AS n`,
    [tenantId, docType],
  );
  return `${r.rows[0].prefix}${String(r.rows[0].n).padStart(5, '0')}`;
}

export async function resolveBranch(tx: Tx, branchId?: string): Promise<string | null> {
  const ctx = currentContext();
  if (
    branchId &&
    !(await tx.query(`SELECT 1 FROM branches WHERE id=$1 AND is_active`, [branchId])).rowCount
  )
    throw fail('BRANCH_NOT_FOUND', 422, 'Branch not found');
  const id =
    branchId ??
    (ctx && ctx.branchScope !== 'all' && ctx.branchScope.length > 0
      ? ctx.branchScope[0]
      : ((await tx.query(`SELECT id FROM branches WHERE is_default`)).rows[0]?.id ?? null));
  if (id && ctx && ctx.branchScope !== 'all' && !ctx.branchScope.includes(id))
    throw fail('BRANCH_FORBIDDEN', 403, 'You do not work in that branch');
  return id;
}

export async function lockContact(
  tx: Tx,
  contactId: string,
  need: 'supplier' | 'customer' | 'any' = 'any',
) {
  const c = (await tx.query(`SELECT * FROM contacts WHERE id=$1 FOR UPDATE`, [contactId])).rows[0];
  if (!c) throw fail('CONTACT_NOT_FOUND', 404, 'Contact not found');
  if (need === 'supplier' && !c.is_supplier)
    throw fail('NOT_A_SUPPLIER', 422, 'This contact is not a supplier');
  if (need === 'customer' && !c.is_customer)
    throw fail('NOT_A_CUSTOMER', 422, 'This contact is not a customer');
  return c;
}

export async function bankCodeFor(
  tx: Tx,
  method: string,
  bankAccountId?: string,
): Promise<string | undefined> {
  if (!bankAccountId) return undefined;
  if (method === 'cash')
    throw fail('CASH_HAS_NO_BANK', 422, 'Cash does not go through a bank account');
  const b = (
    await tx.query(
      `SELECT a.code, b.is_active FROM bank_accounts b JOIN accounts a ON a.id = b.ledger_account_id AND a.tenant_id = b.tenant_id WHERE b.id=$1`,
      [bankAccountId],
    )
  ).rows[0];
  if (!b) throw fail('BANK_ACCOUNT_NOT_FOUND', 404, 'Bank account not found');
  if (!b.is_active)
    throw fail('BANK_ACCOUNT_INACTIVE', 422, 'That bank account is no longer in use');
  return b.code as string;
}

export async function ensureEmployeePayable(tx: Tx, tenantId: string): Promise<void> {
  if ((await tx.query(`SELECT 1 FROM account_mappings WHERE key='EMP_PAYABLE'`)).rowCount) return;
  await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`emp-payable:${tenantId}`]);
  if ((await tx.query(`SELECT 1 FROM account_mappings WHERE key='EMP_PAYABLE'`)).rowCount) return;
  let id = (await tx.query(`SELECT id FROM accounts WHERE code='2150'`)).rows[0]?.id as
    | string
    | undefined;
  if (!id) {
    const parent =
      (await tx.query(`SELECT id FROM accounts WHERE code='2000'`)).rows[0]?.id ?? null;
    id = randomUUID();
    await tx.query(
      `INSERT INTO accounts (id, tenant_id, code, name, type, subtype, parent_id, is_system) VALUES ($1,$2,'2150','Employee reimbursements payable','liability','reimbursements',$3,true)`,
      [id, tenantId, parent],
    );
  }
  await tx.query(
    `INSERT INTO account_mappings (tenant_id, key, account_id) VALUES ($1,'EMP_PAYABLE',$2)`,
    [tenantId, id],
  );
}

/**
 * The ledger account Qard Hasan loans to staff are held in, created on first use: payroll deductions that repay
 * them are credited here. Returns its code.
 */
export async function ensureQardStaffReceivable(tx: Tx, tenantId: string): Promise<string> {
  const found = (
    await tx.query(
      `SELECT code FROM accounts WHERE subtype='qard_staff_receivable' ORDER BY code LIMIT 1`,
    )
  ).rows[0]?.code as string | undefined;
  if (found) return found;
  await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`qard-staff:${tenantId}`]);
  const again = (
    await tx.query(
      `SELECT code FROM accounts WHERE subtype='qard_staff_receivable' ORDER BY code LIMIT 1`,
    )
  ).rows[0]?.code as string | undefined;
  if (again) return again;
  // 1250 by default; the next free code after it when a tenant already used 1250 for something else
  const used = new Set(
    (await tx.query(`SELECT code FROM accounts WHERE code BETWEEN '1250' AND '1299'`)).rows.map(
      (r) => r.code as string,
    ),
  );
  let code = 1250;
  while (used.has(String(code)) && code < 1299) code++;
  if (used.has(String(code)))
    throw fail(
      'NO_ACCOUNT_CODE',
      422,
      'No free account code for staff Qard Hasan loans (1250-1299)',
    );
  const parent = (await tx.query(`SELECT id FROM accounts WHERE code='1000'`)).rows[0]?.id ?? null;
  await tx.query(
    `INSERT INTO accounts (id, tenant_id, code, name, type, subtype, parent_id, is_system)
     VALUES ($1,$2,$3,'Qard Hasan loans to staff','asset','qard_staff_receivable',$4,true)`,
    [randomUUID(), tenantId, String(code), parent],
  );
  return String(code);
}

export async function costAccount(
  tx: Tx,
  accountId: string,
): Promise<{ id: string; code: string }> {
  const a = (
    await tx.query(`SELECT id, code, type, is_active FROM accounts WHERE id=$1`, [accountId])
  ).rows[0];
  if (!a) throw fail('ACCOUNT_NOT_FOUND', 422, 'Account not found');
  if (!a.is_active) throw fail('ACCOUNT_INACTIVE', 422, `Account ${a.code} is inactive`);
  if (a.type !== 'expense' && a.type !== 'asset')
    throw fail('INVALID_COST_ACCOUNT', 422, `Account ${a.code} is not an expense or asset account`);
  return { id: a.id, code: a.code };
}

export const likePattern = (text: string | undefined): string | null => {
  const t = text?.trim();
  return t ? `%${t.replace(/[\\%_]/g, '\\$&')}%` : null;
};
