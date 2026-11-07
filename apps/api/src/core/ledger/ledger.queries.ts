import type { Tx } from '../../db/db.service.js';

export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  type: string;
  debit: bigint;
  credit: bigint;
}

/** Trial balance computed from the lines themselves (the source of truth), for a date range. */
export async function trialBalance(
  tx: Tx,
  tenantId: string,
  from: string,
  to: string,
): Promise<{ rows: TrialBalanceRow[]; totalDebit: bigint; totalCredit: bigint }> {
  const r = await tx.query(
    `SELECT a.id, a.code, a.name, a.type, COALESCE(SUM(l.debit),0) AS debit, COALESCE(SUM(l.credit),0) AS credit
       FROM accounts a
       JOIN journal_lines l ON l.tenant_id=a.tenant_id AND l.account_id=a.id
       JOIN journal_entries e ON e.tenant_id=l.tenant_id AND e.id=l.entry_id
      WHERE a.tenant_id=$1 AND e.entry_date BETWEEN $2 AND $3
      GROUP BY a.id, a.code, a.name, a.type ORDER BY a.code`,
    [tenantId, from, to],
  );
  const rows = r.rows.map((x) => ({
    accountId: x.id,
    code: x.code,
    name: x.name,
    type: x.type,
    debit: BigInt(x.debit),
    credit: BigInt(x.credit),
  }));
  return {
    rows,
    totalDebit: rows.reduce((s, x) => s + x.debit, 0n),
    totalCredit: rows.reduce((s, x) => s + x.credit, 0n),
  };
}

/** Nightly integrity check: running totals must equal the sum of the lines. Returns discrepancies (empty means healthy). */
export async function verifyPeriodBalances(
  tx: Tx,
  tenantId: string,
): Promise<Array<{ periodId: string; accountId: string; stored: string; actual: string }>> {
  const r = await tx.query(
    `WITH actual AS (
        SELECT e.period_id, l.account_id, COALESCE(l.branch_id, e.branch_id, '00000000-0000-0000-0000-000000000000'::uuid) AS branch_id,
               SUM(l.debit) AS d, SUM(l.credit) AS c
          FROM journal_lines l JOIN journal_entries e ON e.tenant_id=l.tenant_id AND e.id=l.entry_id
         WHERE l.tenant_id=$1 GROUP BY 1,2,3)
     SELECT COALESCE(a.period_id, b.period_id) AS period_id, COALESCE(a.account_id, b.account_id) AS account_id,
            COALESCE(b.debit_total,0)||'/'||COALESCE(b.credit_total,0) AS stored, COALESCE(a.d,0)||'/'||COALESCE(a.c,0) AS actual
       FROM actual a FULL JOIN (SELECT * FROM period_balances WHERE tenant_id=$1) b
         ON a.period_id=b.period_id AND a.account_id=b.account_id AND a.branch_id=b.branch_id
      WHERE COALESCE(a.d,0) <> COALESCE(b.debit_total,0) OR COALESCE(a.c,0) <> COALESCE(b.credit_total,0)`,
    [tenantId],
  );
  return r.rows.map((x) => ({
    periodId: x.period_id,
    accountId: x.account_id,
    stored: x.stored,
    actual: x.actual,
  }));
}
