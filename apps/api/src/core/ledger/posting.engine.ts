import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { DomainError } from '../../common/domain-error.js';
import type { Tx } from '../../db/db.service.js';
import { mirrorLines, type PostingRequest, validatePosting } from './domain/posting.js';

export interface PostedEntry {
  id: string;
  entryNo: number;
  entryDate: string;
  periodId: string;
  replayed: boolean;
}

const NIL = '00000000-0000-0000-0000-000000000000';
const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

interface EntryRow {
  id: string;
  entry_no: string;
  entry_date: string;
  period_id: string;
}
const toPosted = (r: EntryRow, replayed: boolean): PostedEntry => ({
  id: r.id,
  entryNo: Number(r.entry_no),
  entryDate: r.entry_date,
  periodId: r.period_id,
  replayed,
});

/**
 * The single path into the ledger (TRD 7.1). Callers pass the transaction from DbService, so the posting commits or
 * rolls back together with the document that caused it. The database triggers are the last line of defence; these
 * checks exist to give clear errors first.
 */
@Injectable()
export class PostingEngine {
  /** Posts an entry. Safe to retry: the same source event returns the existing entry. */
  async post(tx: Tx, tenantId: string, req: PostingRequest): Promise<PostedEntry> {
    const lines = validatePosting(req);

    const existing = await this.findOriginal(tx, tenantId, req.sourceType, req.sourceId);
    if (existing) return toPosted(existing, true);

    const period = await this.periodFor(tx, tenantId, req.entryDate);
    const accounts = await this.resolveAccounts(tx, tenantId, lines);

    await tx.query('SAVEPOINT posting');
    const entryNo = await this.nextEntryNo(tx, tenantId);
    const id = randomUUID();
    const inserted = await tx.query<EntryRow>(
      `INSERT INTO journal_entries (id, tenant_id, entry_no, entry_date, period_id, branch_id, source_type, source_id, memo, currency, posted_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT ON CONSTRAINT journal_entries_one_posting_per_source DO NOTHING
       RETURNING id, entry_no, entry_date::text, period_id`,
      [
        id,
        tenantId,
        entryNo,
        req.entryDate,
        period.id,
        req.branchId ?? null,
        req.sourceType,
        req.sourceId,
        req.memo ?? null,
        req.currency,
        req.postedBy ?? null,
      ],
    );
    if (inserted.rowCount === 0) {
      // Lost a race with an identical concurrent post. Undo our number and return the winner.
      await tx.query('ROLLBACK TO SAVEPOINT posting');
      const winner = await this.findOriginal(tx, tenantId, req.sourceType, req.sourceId);
      if (!winner)
        throw fail('POSTING_CONFLICT', 409, 'The posting conflicted and could not be completed');
      return toPosted(winner, true);
    }
    await tx.query('RELEASE SAVEPOINT posting');

    await this.insertLines(tx, tenantId, id, period.id, req.branchId, lines, accounts);
    return toPosted(inserted.rows[0]!, false);
  }

  /** Reverses a posted entry with a mirror entry dated entryDate (which must be in an open period). One reversal per entry. */
  async reverse(
    tx: Tx,
    tenantId: string,
    entryId: string,
    opts: { entryDate: string; memo?: string; postedBy?: string },
  ): Promise<PostedEntry> {
    const orig = await tx.query(
      `SELECT id, source_type, source_id, branch_id, currency, reversal_of_id, memo FROM journal_entries WHERE tenant_id=$1 AND id=$2`,
      [tenantId, entryId],
    );
    const o = orig.rows[0];
    if (!o) throw fail('ENTRY_NOT_FOUND', 404, 'Journal entry not found');
    if (o.reversal_of_id)
      throw fail(
        'CANNOT_REVERSE_REVERSAL',
        409,
        'A reversal cannot be reversed. Post a new entry instead',
      );

    const already = await tx.query(
      `SELECT id FROM journal_entries WHERE tenant_id=$1 AND reversal_of_id=$2`,
      [tenantId, entryId],
    );
    if (already.rowCount)
      throw fail('ALREADY_REVERSED', 409, 'This entry has already been reversed');

    const origLines = await tx.query(
      `SELECT account_id, debit, credit, contact_id, project_id, fund_id, branch_id, memo FROM journal_lines WHERE tenant_id=$1 AND entry_id=$2 ORDER BY line_no`,
      [tenantId, entryId],
    );
    const mirrored = mirrorLines(
      origLines.rows.map((l) => ({ ...l, debit: BigInt(l.debit), credit: BigInt(l.credit) })),
    );

    const period = await this.periodFor(tx, tenantId, opts.entryDate);
    await tx.query('SAVEPOINT reversal');
    const entryNo = await this.nextEntryNo(tx, tenantId);
    const id = randomUUID();
    const ins = await tx.query<EntryRow>(
      `INSERT INTO journal_entries (id, tenant_id, entry_no, entry_date, period_id, branch_id, source_type, source_id, memo, currency, reversal_of_id, posted_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT ON CONSTRAINT journal_entries_one_posting_per_source DO NOTHING
       RETURNING id, entry_no, entry_date::text, period_id`,
      [
        id,
        tenantId,
        entryNo,
        opts.entryDate,
        period.id,
        o.branch_id,
        o.source_type,
        o.source_id,
        opts.memo ?? `Reversal of entry ${entryId}`,
        o.currency,
        entryId,
        opts.postedBy ?? null,
      ],
    );
    if (ins.rowCount === 0) {
      await tx.query('ROLLBACK TO SAVEPOINT reversal');
      throw fail('ALREADY_REVERSED', 409, 'This entry has already been reversed');
    }
    await tx.query('RELEASE SAVEPOINT reversal');

    await this.insertLinesRaw(tx, tenantId, id, period.id, o.branch_id, mirrored);
    return toPosted(ins.rows[0]!, false);
  }

  // ---------- internals ----------

  private async findOriginal(
    tx: Tx,
    tenantId: string,
    sourceType: string,
    sourceId: string,
  ): Promise<EntryRow | undefined> {
    const r = await tx.query<EntryRow>(
      `SELECT id, entry_no, entry_date::text, period_id FROM journal_entries
        WHERE tenant_id=$1 AND source_type=$2 AND source_id=$3 AND reversal_of_id IS NULL`,
      [tenantId, sourceType, sourceId],
    );
    return r.rows[0];
  }

  private async periodFor(tx: Tx, tenantId: string, date: string): Promise<{ id: string }> {
    const r = await tx.query(
      `SELECT id, name, status FROM fiscal_periods WHERE tenant_id=$1 AND $2::date BETWEEN start_date AND end_date`,
      [tenantId, date],
    );
    const p = r.rows[0];
    if (!p)
      throw fail(
        'PERIOD_NOT_FOUND',
        422,
        `No fiscal period covers ${date}. Create the fiscal year first`,
      );
    if (p.status !== 'open')
      throw fail('PERIOD_CLOSED', 409, `${p.name} is closed. Reverse into an open period instead`);
    return { id: p.id };
  }

  /** Gap-free: the row lock is held until commit, and a rolled-back transaction never consumes a number. */
  private async nextEntryNo(tx: Tx, tenantId: string): Promise<number> {
    await tx.query(
      `INSERT INTO document_sequences (tenant_id, doc_type, scope) VALUES ($1,'journal','') ON CONFLICT DO NOTHING`,
      [tenantId],
    );
    const r = await tx.query(
      `UPDATE document_sequences SET next_value = next_value + 1
        WHERE tenant_id=$1 AND doc_type='journal' AND scope='' RETURNING next_value - 1 AS value`,
      [tenantId],
    );
    return Number(r.rows[0].value);
  }

  private async resolveAccounts(
    tx: Tx,
    tenantId: string,
    lines: ReturnType<typeof validatePosting>,
  ): Promise<Map<string, string>> {
    const keys = [...new Set(lines.map((l) => l.accountKey).filter((x): x is string => !!x))];
    const codes = [...new Set(lines.map((l) => l.accountCode).filter((x): x is string => !!x))];
    const out = new Map<string, string>();

    const rows = await tx.query(
      `SELECT 'code:' || a.code AS ref, a.id, a.is_active, a.flags FROM accounts a WHERE a.tenant_id=$1 AND a.code = ANY($2)
       UNION ALL
       SELECT 'key:' || m.key, a.id, a.is_active, a.flags FROM account_mappings m JOIN accounts a ON a.tenant_id=m.tenant_id AND a.id=m.account_id
        WHERE m.tenant_id=$1 AND m.key = ANY($3)`,
      [tenantId, codes, keys],
    );
    for (const r of rows.rows) {
      const label = String(r.ref).slice(r.ref.indexOf(':') + 1);
      if (r.flags?.header)
        throw fail(
          'ACCOUNT_IS_HEADER',
          422,
          `Account ${label} is a heading. Post to one of its sub-accounts`,
        );
      if (!r.is_active)
        throw fail(
          'ACCOUNT_INACTIVE',
          422,
          `Account ${String(r.ref).slice(r.ref.indexOf(':') + 1)} is inactive`,
        );
      out.set(r.ref, r.id);
    }
    for (const c of codes)
      if (!out.has('code:' + c))
        throw fail('ACCOUNT_NOT_FOUND', 422, `Account ${c} does not exist`);
    for (const k of keys)
      if (!out.has('key:' + k))
        throw fail('ACCOUNT_NOT_MAPPED', 422, `No account is mapped for ${k}`);
    return out;
  }

  private async insertLines(
    tx: Tx,
    tenantId: string,
    entryId: string,
    periodId: string,
    entryBranch: string | undefined,
    lines: ReturnType<typeof validatePosting>,
    accounts: Map<string, string>,
  ) {
    const resolved = lines.map((l) => ({
      account_id: accounts.get(l.accountKey ? 'key:' + l.accountKey : 'code:' + l.accountCode!)!,
      debit: l.debit,
      credit: l.credit,
      contact_id: l.contactId ?? null,
      project_id: l.projectId ?? null,
      fund_id: l.fundId ?? null,
      branch_id: l.branchId ?? null,
      memo: l.memo ?? null,
    }));
    await this.insertLinesRaw(tx, tenantId, entryId, periodId, entryBranch ?? null, resolved);
  }

  private async insertLinesRaw(
    tx: Tx,
    tenantId: string,
    entryId: string,
    periodId: string,
    entryBranch: string | null | undefined,
    lines: Array<{
      account_id: string;
      debit: bigint;
      credit: bigint;
      contact_id?: string | null;
      project_id?: string | null;
      fund_id?: string | null;
      branch_id?: string | null;
      memo?: string | null;
    }>,
  ) {
    let n = 0;
    for (const l of lines) {
      await tx.query(
        `INSERT INTO journal_lines (id, tenant_id, entry_id, line_no, account_id, debit, credit, contact_id, project_id, fund_id, branch_id, memo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          randomUUID(),
          tenantId,
          entryId,
          ++n,
          l.account_id,
          l.debit.toString(),
          l.credit.toString(),
          l.contact_id ?? null,
          l.project_id ?? null,
          l.fund_id ?? null,
          l.branch_id ?? null,
          l.memo ?? null,
        ],
      );
    }
    // Running totals per period, account and branch. Sorted so concurrent postings take row locks in the same order.
    const totals = new Map<string, { account: string; branch: string; d: bigint; c: bigint }>();
    for (const l of lines) {
      const branch = l.branch_id ?? entryBranch ?? NIL;
      const k = `${l.account_id}|${branch}`;
      const t = totals.get(k) ?? { account: l.account_id, branch, d: 0n, c: 0n };
      t.d += l.debit;
      t.c += l.credit;
      totals.set(k, t);
    }
    for (const t of [...totals.values()].sort((a, b) =>
      (a.account + a.branch).localeCompare(b.account + b.branch),
    )) {
      await tx.query(
        `INSERT INTO period_balances (tenant_id, period_id, account_id, branch_id, debit_total, credit_total)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (tenant_id, period_id, account_id, branch_id)
         DO UPDATE SET debit_total = period_balances.debit_total + EXCLUDED.debit_total,
                       credit_total = period_balances.credit_total + EXCLUDED.credit_total`,
        [tenantId, periodId, t.account, t.branch, t.d.toString(), t.c.toString()],
      );
    }
  }
}
