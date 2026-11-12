import { DomainError } from '../common/domain-error.js';
import { currentContext } from '../common/request-context.js';
import type { Tx } from '../db/db.service.js';

export const fail = (code: string, status: number, msg: string) =>
  new DomainError(code, status, msg);
/** Today's date in Lagos, which is the date a Nigerian business means by "today". */
export const lagosDate = (d: Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(d);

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

/**
 * The ledger code of the bank account money moves through, when a named one was chosen. Cash has no bank account, and a bank
 * account must be this company's and active. Without a choice the main bank account (the BANK_DEFAULT mapping) is used.
 */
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

/**
 * A pattern for ILIKE from words a person typed: what they typed is looked for as it is, anywhere in the text. The characters
 * that mean something to LIKE (percent, underscore, backslash) are escaped, so typing them cannot widen the search.
 */
export const likePattern = (text: string | undefined): string | null => {
  const t = text?.trim();
  return t ? `%${t.replace(/[\\%_]/g, '\\$&')}%` : null;
};
