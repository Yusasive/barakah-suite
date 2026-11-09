import { DomainError } from '../common/domain-error.js';
import { currentContext } from '../common/request-context.js';
import type { Tx } from '../db/db.service.js';
import { lagosDate } from './sales.service.js';

export const fail = (code: string, status: number, msg: string) =>
  new DomainError(code, status, msg);
export { lagosDate };

/** Gap-free numbering: the sequence row is locked until the document is saved, and a rolled-back document never uses a number. */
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

/** The branch a document belongs to: the one named (which must exist and be allowed to this person), else the default. */
export async function resolveBranch(tx: Tx, branchId?: string): Promise<string | null> {
  const ctx = currentContext();
  if (
    branchId &&
    !(await tx.query(`SELECT 1 FROM branches WHERE id=$1 AND is_active`, [branchId])).rowCount
  )
    throw fail('BRANCH_NOT_FOUND', 422, 'Branch not found');
  const id =
    branchId ?? (await tx.query(`SELECT id FROM branches WHERE is_default`)).rows[0]?.id ?? null;
  if (id && ctx && ctx.branchScope !== 'all' && !ctx.branchScope.includes(id))
    throw fail('BRANCH_FORBIDDEN', 403, 'You do not work in that branch');
  return id;
}

/** One lock per contact serialises everything that moves their balance. Locking order everywhere: contact, then documents by id. */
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

/** The expense or asset account a cost may be charged to. */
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
