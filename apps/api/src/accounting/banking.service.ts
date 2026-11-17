import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type {
  bankAccountSchema,
  bookLineSchema,
  importStatementSchema,
  reconciliationSchema,
  transferSchema,
  updateBankAccountSchema,
  updateReconciliationSchema,
} from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../common/clock.js';
import { DomainError } from '../common/domain-error.js';
import { PostingEngine } from '../core/ledger/posting.engine.js';
import { DbService, type Tx } from '../db/db.service.js';
import {
  autoMatch,
  candidates,
  fingerprints,
  parseCsv,
  reconciliationDifference,
  readStatement,
  type StatementRow,
} from './banking.logic.js';
import { InvoicePaymentsService } from './invoice-payments.service.js';
import { fail, lagosDate, nextNumber } from './shared.js';
import { type Actor, retryOnKeyRace } from './sales.service.js';

const mask = (n: string | null) =>
  n ? `${'*'.repeat(Math.max(0, n.length - 4))}${n.slice(-4)}` : null;

/** Ledger lines on a bank account that are not yet cleared against a statement line. */
const UNMATCHED_LEDGER = `SELECT jl.id, je.entry_date::text AS date, jl.debit - jl.credit AS amount, COALESCE(jl.memo, je.memo) AS memo, je.source_type, je.entry_no, je.reversal_of_id IS NOT NULL AS reversal
  FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
 WHERE jl.account_id = $1 AND NOT EXISTS (SELECT 1 FROM bank_statement_lines s WHERE s.matched_journal_line_id = jl.id)`;

const ledgerView = (x: any) => ({
  id: x.id,
  date: x.date,
  amount: String(x.amount),
  memo: x.memo,
  type: x.source_type,
  entryNo: Number(x.entry_no),
  reversal: x.reversal,
});
const lineView = (x: any) => ({
  id: x.id,
  date: x.txn_d,
  description: x.description,
  reference: x.reference,
  amount: String(x.amount),
  balance: x.balance === null ? null : String(x.balance),
  matched: x.matched_journal_line_id
    ? {
        journalLineId: x.matched_journal_line_id,
        entryNo: x.entry_no === null ? null : Number(x.entry_no),
        memo: x.matched_memo,
        at: x.matched_at,
        booked: !!x.booked_entry_id,
      }
    : null,
});

@Injectable()
export class BankingService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(PostingEngine) private readonly posting: PostingEngine,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(InvoicePaymentsService) private readonly lookups: InvoicePaymentsService,
  ) {}
  private today = () => lagosDate(this.clock.now());

  // ============================================================ bank accounts

  /** The main bank account (the BANK_DEFAULT mapping) is a bank account too, created the first time anyone looks. */
  private async ensureDefault(tx: Tx, tenantId: string) {
    const has = (await tx.query(`SELECT 1 FROM bank_accounts WHERE is_default`)).rowCount;
    if (has) return;
    const m = (await tx.query(`SELECT account_id FROM account_mappings WHERE key='BANK_DEFAULT'`))
      .rows[0];
    if (!m) return;
    await tx.query(
      `INSERT INTO bank_accounts (id, tenant_id, name, ledger_account_id, is_default) VALUES ($1,$2,'Main bank account',$3,true) ON CONFLICT DO NOTHING`,
      [randomUUID(), tenantId, m.account_id],
    );
  }

  private async load(tx: Tx, id: string, lock = false) {
    const b = (
      await tx.query(
        `SELECT b.*, a.code AS ledger_code, a.name AS ledger_name FROM bank_accounts b JOIN accounts a ON a.id = b.ledger_account_id AND a.tenant_id = b.tenant_id WHERE b.id=$1 ${lock ? 'FOR UPDATE OF b' : ''}`,
        [id],
      )
    ).rows[0];
    if (!b) throw fail('BANK_ACCOUNT_NOT_FOUND', 404, 'Bank account not found');
    return b;
  }

  private async summary(tx: Tx, b: any) {
    const bal = BigInt(
      (
        await tx.query(
          `SELECT COALESCE(SUM(debit - credit),0) AS b FROM journal_lines WHERE account_id=$1`,
          [b.ledger_account_id],
        )
      ).rows[0].b,
    );
    const unmatchedStmt = (
      await tx.query(
        `SELECT COUNT(*)::int AS n FROM bank_statement_lines WHERE bank_account_id=$1 AND matched_journal_line_id IS NULL`,
        [b.id],
      )
    ).rows[0].n;
    const unmatchedBook = (
      await tx.query(`SELECT COUNT(*)::int AS n FROM (${UNMATCHED_LEDGER}) u`, [
        b.ledger_account_id,
      ])
    ).rows[0].n;
    const last = (
      await tx.query(
        `SELECT as_of::text AS d FROM bank_reconciliations WHERE bank_account_id=$1 AND status='finished' ORDER BY as_of DESC LIMIT 1`,
        [b.id],
      )
    ).rows[0];
    return {
      id: b.id,
      name: b.name,
      bankName: b.bank_name,
      accountNumber: mask(b.account_number),
      /** The name the bank holds the account in, when it was checked with the bank. */
      accountHolder: (b.account_holder as string | null) ?? null,
      verified: b.verified_at !== null && b.verified_at !== undefined,
      currency: b.currency,
      isDefault: b.is_default,
      isActive: b.is_active,
      ledgerAccount: { id: b.ledger_account_id, code: b.ledger_code, name: b.ledger_name },
      ledgerBalance: bal.toString(),
      unmatchedStatementLines: unmatchedStmt,
      unclearedLedgerLines: unmatchedBook,
      lastReconciledTo: last?.d ?? null,
    };
  }

  async listAccounts(a: Actor) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      await this.ensureDefault(tx, a.tenantId);
      const r = await tx.query(
        `SELECT b.*, x.code AS ledger_code, x.name AS ledger_name FROM bank_accounts b JOIN accounts x ON x.id = b.ledger_account_id AND x.tenant_id = b.tenant_id ORDER BY b.is_default DESC, lower(b.name), b.id`,
      );
      return { bankAccounts: await Promise.all(r.rows.map((b) => this.summary(tx, b))) };
    });
  }

  /**
   * The bank accounts money can be paid into or out of, for the dropdown on a payment. Everyone who records payments needs this,
   * including people who may not open Banking, so it carries only what they must tell the accounts apart by.
   */
  async options(a: Actor) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      await this.ensureDefault(tx, a.tenantId);
      const r = await tx.query(
        `SELECT id, name, bank_name, right(account_number, 4) AS last4, is_default FROM bank_accounts WHERE is_active ORDER BY is_default DESC, lower(name), id`,
      );
      return {
        bankAccounts: r.rows.map((b) => ({
          id: b.id as string,
          name: b.name as string,
          bankName: (b.bank_name as string | null) ?? null,
          last4: (b.last4 as string | null) ?? null,
          isDefault: b.is_default as boolean,
        })),
      };
    });
  }

  async getAccount(a: Actor, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      await this.ensureDefault(tx, a.tenantId);
      return this.summary(tx, await this.load(tx, id));
    });
  }

  /** The banks a business can pick from. */
  async directory() {
    return { banks: await this.lookups.banks() };
  }

  /** Asks the bank whose account this is, so the person can see the name before saving. */
  verify(bankCode: string, accountNumber: string) {
    return this.lookups.lookup(bankCode, accountNumber);
  }

  /**
   * Checks a bank and account number with the bank. A number the bank does not recognise is refused, so a typo never becomes a
   * bank account in the books. If the bank's service is down the account can still be added, and is simply marked unverified.
   */
  private async check(i: { bankCode?: string; accountNumber?: string | null }) {
    if (!i.bankCode) return null;
    let bankName: string | undefined;
    try {
      bankName = (await this.lookups.banks()).find((b) => b.code === i.bankCode)?.name;
    } catch (e) {
      if (e instanceof DomainError && e.code === 'TEMPORARILY_UNAVAILABLE')
        return { unverified: true as const };
      throw e;
    }
    if (!bankName) throw fail('UNKNOWN_BANK', 422, 'Choose a bank from the list');
    try {
      const r = await this.lookups.lookup(i.bankCode, i.accountNumber ?? '');
      return { bankName, holder: r.accountName, unverified: false as const };
    } catch (e) {
      if (e instanceof DomainError && e.code === 'TEMPORARILY_UNAVAILABLE')
        return { bankName, unverified: true as const };
      throw e;
    }
  }

  async createAccount(a: Actor, i: z.infer<typeof bankAccountSchema>) {
    // asked outside the transaction: a call to the bank must not hold the books' locks
    const checked = await this.check(i);
    return this.db.forTenant(a.tenantId, async (tx) => {
      await this.ensureDefault(tx, a.tenantId);
      let ledgerId = i.ledgerAccountId;
      if (ledgerId) {
        const x = (
          await tx.query(`SELECT id, type, subtype, is_active FROM accounts WHERE id=$1`, [
            ledgerId,
          ])
        ).rows[0];
        if (!x) throw fail('ACCOUNT_NOT_FOUND', 422, 'Account not found');
        if (x.type !== 'asset' || x.subtype !== 'bank')
          throw fail('NOT_A_BANK_ACCOUNT', 422, 'That account in the chart is not a bank account');
        if (!x.is_active) throw fail('ACCOUNT_INACTIVE', 422, 'That account is inactive');
        if (
          (await tx.query(`SELECT 1 FROM bank_accounts WHERE ledger_account_id=$1`, [ledgerId]))
            .rowCount
        )
          throw fail('ALREADY_A_BANK_ACCOUNT', 409, 'That account already is a bank account');
      } else {
        // The next free code in the bank range, under the assets parent.
        const used = new Set(
          (await tx.query(`SELECT code FROM accounts WHERE code ~ '^11[1-9][0-9]$'`)).rows.map(
            (r) => r.code as string,
          ),
        );
        let code: string | undefined;
        for (let n = 1111; n <= 1199; n++)
          if (!used.has(String(n))) {
            code = String(n);
            break;
          }
        if (!code)
          throw fail(
            'NO_FREE_ACCOUNT_CODE',
            409,
            'The bank account codes (1111 to 1199) are all in use',
          );
        const parent =
          (await tx.query(`SELECT id FROM accounts WHERE code='1000'`)).rows[0]?.id ?? null;
        ledgerId = randomUUID();
        await tx.query(
          `INSERT INTO accounts (id, tenant_id, code, name, type, subtype, parent_id) VALUES ($1,$2,$3,$4,'asset','bank',$5)`,
          [ledgerId, a.tenantId, code, `Bank - ${i.name}`, parent],
        );
      }
      const id = randomUUID();
      await tx.query(
        `INSERT INTO bank_accounts (id, tenant_id, name, bank_name, account_number, ledger_account_id, created_by, bank_code, account_holder, verified_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          id,
          a.tenantId,
          i.name.trim(),
          (checked && 'bankName' in checked ? checked.bankName : undefined) ?? i.bankName ?? null,
          i.accountNumber ?? null,
          ledgerId,
          a.userId,
          i.bankCode ?? null,
          checked && !checked.unverified ? checked.holder : null,
          checked && !checked.unverified ? this.clock.now().toISOString() : null,
        ],
      );
      const opening = i.openingBalance ? BigInt(i.openingBalance) : 0n;
      if (opening > 0n) {
        const code = (await tx.query(`SELECT code FROM accounts WHERE id=$1`, [ledgerId])).rows[0]
          .code as string;
        const date = i.openingDate ?? this.today();
        if (date > this.today())
          throw fail('FUTURE_DATE', 422, 'The opening balance cannot be dated in the future');
        await this.posting.post(tx, a.tenantId, {
          entryDate: date,
          sourceType: 'bank_opening_balance',
          sourceId: id,
          currency: 'NGN',
          memo: `Opening balance: ${i.name.trim()}`,
          postedBy: a.userId,
          lines: [
            { accountCode: code, debit: opening },
            { accountCode: '3100', credit: opening },
          ],
        });
      }
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'bank_account_created',
        category: 'financial',
        entityType: 'bank_account',
        entityId: id,
        summary: `Bank account ${i.name.trim()} added`,
      });
      return this.summary(tx, await this.load(tx, id));
    });
  }

  async updateAccount(a: Actor, id: string, i: z.infer<typeof updateBankAccountSchema>) {
    const checked = await this.check(i); // asked of the bank outside the transaction
    return this.db.forTenant(a.tenantId, async (tx) => {
      const b = await this.load(tx, id, true);
      if (i.isActive === false && b.is_default)
        throw fail(
          'CANNOT_DEACTIVATE_DEFAULT',
          409,
          'The main bank account cannot be switched off',
        );
      await tx.query(
        `UPDATE bank_accounts SET name=$2, bank_name=$3, account_number=$4, is_active=$5, updated_at=$6, bank_code=$7, account_holder=$8, verified_at=$9 WHERE id=$1`,
        [
          id,
          i.name?.trim() ?? b.name,
          (checked && 'bankName' in checked ? checked.bankName : undefined) ??
            (i.bankName === undefined ? b.bank_name : i.bankName),
          i.accountNumber === undefined ? b.account_number : i.accountNumber,
          i.isActive ?? b.is_active,
          this.clock.now().toISOString(),
          // a new number is only as good as its check: without one the old holder's name must not stay beside it
          i.bankCode ?? (i.accountNumber === undefined ? b.bank_code : null),
          checked && !checked.unverified
            ? checked.holder
            : i.accountNumber === undefined
              ? b.account_holder
              : null,
          checked && !checked.unverified
            ? this.clock.now().toISOString()
            : i.accountNumber === undefined
              ? b.verified_at
              : null,
        ],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'bank_account_updated',
        category: 'financial',
        entityType: 'bank_account',
        entityId: id,
        summary: `Bank account ${i.name ?? b.name} updated`,
        changes: {
          name: { from: b.name, to: i.name ?? b.name },
          isActive: { from: b.is_active, to: i.isActive ?? b.is_active },
        },
      });
      return this.summary(tx, await this.load(tx, id));
    });
  }

  // ======================================================= statement import

  /**
   * Adds a bank statement's lines. Re-importing a file, or an overlapping one, adds only what is new. A file with any bad row is
   * refused whole, with every problem listed by line number, so a half-read statement can never be reconciled against.
   */
  async importStatement(a: Actor, accountId: string, i: z.infer<typeof importStatementSchema>) {
    let rows: StatementRow[];
    if (i.csv !== undefined) {
      let table: string[][];
      try {
        table = parseCsv(i.csv);
      } catch (e) {
        throw new DomainError('INVALID_CSV', 422, (e as Error).message);
      }
      const r = readStatement(table, i.dateOrder ?? 'dmy');
      if (r.problems.length)
        throw new DomainError(
          'INVALID_STATEMENT',
          422,
          'The statement could not be read. Nothing was imported',
          r.problems
            .slice(0, 50)
            .map((p) => ({ path: `line ${p.line}`, message: p.problem, code: 'INVALID_ROW' })),
        );
      rows = r.rows;
    } else {
      rows = i.rows!.map((x) => ({
        date: x.date,
        description: x.description,
        reference: x.reference ?? null,
        amount: BigInt(x.amount) /* kobo, as the contract says */,
        balance: x.balance === undefined ? null : BigInt(x.balance),
      }));
    }
    if (rows.length > 5000)
      throw fail('TOO_MANY_LINES', 422, 'A statement import is limited to 5,000 lines');
    return this.db.forTenant(a.tenantId, async (tx) => {
      const b = await this.load(tx, accountId, true);
      if (!b.is_active)
        throw fail('BANK_ACCOUNT_INACTIVE', 422, 'That bank account is no longer in use');
      const prints = fingerprints(rows);
      const importId = randomUUID();
      const dates = rows.map((r) => r.date).sort();
      await tx.query(
        `INSERT INTO bank_statement_imports (id, tenant_id, bank_account_id, source, file_name, lines_in_file, lines_added, lines_skipped, date_from, date_to, imported_by) VALUES ($1,$2,$3,$4,$5,$6,0,0,$7,$8,$9)`,
        [
          importId,
          a.tenantId,
          accountId,
          i.csv !== undefined ? 'csv' : 'rows',
          i.fileName ?? null,
          rows.length,
          dates[0],
          dates.at(-1),
          a.userId,
        ],
      );
      let added = 0;
      for (const [n, r] of rows.entries()) {
        const ins = await tx.query(
          `INSERT INTO bank_statement_lines (id, tenant_id, bank_account_id, import_id, txn_date, description, reference, amount, balance, fingerprint) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (tenant_id, bank_account_id, fingerprint) DO NOTHING`,
          [
            randomUUID(),
            a.tenantId,
            accountId,
            importId,
            r.date,
            r.description.slice(0, 300),
            r.reference,
            r.amount.toString(),
            r.balance?.toString() ?? null,
            prints[n],
          ],
        );
        added += ins.rowCount ?? 0;
      }
      await tx.query(
        `UPDATE bank_statement_imports SET lines_added=$2, lines_skipped=$3 WHERE id=$1`,
        [importId, added, rows.length - added],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'statement_imported',
        category: 'financial',
        entityType: 'bank_account',
        entityId: accountId,
        summary: `${added} statement lines imported to ${b.name}${added < rows.length ? ` (${rows.length - added} already there)` : ''}`,
        changes: { lines: { from: null, to: String(added) } },
      });
      return {
        importId,
        linesInFile: rows.length,
        added,
        skipped: rows.length - added,
        from: dates[0],
        to: dates.at(-1),
      };
    });
  }

  async listLines(
    a: Actor,
    accountId: string,
    q: {
      status?: 'matched' | 'unmatched';
      from?: string;
      to?: string;
      limit?: number;
      offset?: number;
    },
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      await this.load(tx, accountId);
      const r = await tx.query(
        `SELECT s.*, s.txn_date::text AS txn_d, je.entry_no, COALESCE(jl.memo, je.memo) AS matched_memo
           FROM bank_statement_lines s LEFT JOIN journal_lines jl ON jl.id = s.matched_journal_line_id LEFT JOIN journal_entries je ON je.id = jl.entry_id
          WHERE s.bank_account_id=$1 AND ($2::text IS NULL OR ($2 = 'matched') = (s.matched_journal_line_id IS NOT NULL))
            AND ($3::date IS NULL OR s.txn_date >= $3) AND ($4::date IS NULL OR s.txn_date <= $4)
          ORDER BY s.txn_date DESC, s.created_at DESC, s.id LIMIT $5 OFFSET $6`,
        [
          accountId,
          q.status ?? null,
          q.from ?? null,
          q.to ?? null,
          Math.min(q.limit ?? 100, 500),
          q.offset ?? 0,
        ],
      );
      return { lines: r.rows.map(lineView) };
    });
  }

  /** What the books hold on this account that the bank has not yet been matched against. */
  async unclearedLedger(
    a: Actor,
    accountId: string,
    q: { from?: string; to?: string; limit?: number; offset?: number },
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const b = await this.load(tx, accountId);
      const r = await tx.query(
        `SELECT * FROM (${UNMATCHED_LEDGER}) u WHERE ($2::date IS NULL OR u.date::date >= $2) AND ($3::date IS NULL OR u.date::date <= $3) ORDER BY u.date DESC, u.entry_no DESC LIMIT $4 OFFSET $5`,
        [
          b.ledger_account_id,
          q.from ?? null,
          q.to ?? null,
          Math.min(q.limit ?? 100, 500),
          q.offset ?? 0,
        ],
      );
      return { lines: r.rows.map(ledgerView) };
    });
  }

  // ============================================================== matching

  /** The date up to which reconciliation is finished. Matches on or before it are fixed. */
  private async lockedUntil(tx: Tx, accountId: string): Promise<string | null> {
    return (
      (
        await tx.query(
          `SELECT max(as_of)::text AS d FROM bank_reconciliations WHERE bank_account_id=$1 AND status='finished'`,
          [accountId],
        )
      ).rows[0]?.d ?? null
    );
  }

  private async loadLine(tx: Tx, lineId: string, lock = false) {
    const l = (
      await tx.query(
        `SELECT s.*, s.txn_date::text AS txn_d FROM bank_statement_lines s WHERE s.id=$1 ${lock ? 'FOR UPDATE OF s' : ''}`,
        [lineId],
      )
    ).rows[0];
    if (!l) throw fail('STATEMENT_LINE_NOT_FOUND', 404, 'Statement line not found');
    return l;
  }

  async suggestions(a: Actor, lineId: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const l = await this.loadLine(tx, lineId);
      const b = await this.load(tx, l.bank_account_id);
      if (l.matched_journal_line_id) return { line: { id: l.id, matched: true }, suggestions: [] };
      const book = (await tx.query(`SELECT * FROM (${UNMATCHED_LEDGER}) u`, [b.ledger_account_id]))
        .rows;
      const cs = candidates(
        {
          id: l.id,
          date: l.txn_d,
          amount: BigInt(l.amount),
          description: l.description,
          reference: l.reference,
        },
        book.map((x) => ({ id: x.id, date: x.date, amount: BigInt(x.amount), memo: x.memo })),
      );
      const byId = new Map(book.map((x) => [x.id, x]));
      return {
        line: { id: l.id, matched: false },
        suggestions: cs.slice(0, 5).map((c) => ({
          ...ledgerView(byId.get(c.bookId)),
          score: c.score,
          daysApart: c.daysApart,
          reason: c.reason,
        })),
      };
    });
  }

  /** Matches what is unambiguous and leaves the rest for a person. */
  async autoMatch(a: Actor, accountId: string, q: { from?: string; to?: string }) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const b = await this.load(tx, accountId, true);
      const locked = await this.lockedUntil(tx, accountId);
      const stmt = (
        await tx.query(
          `SELECT id, txn_date::text AS date, amount, description, reference FROM bank_statement_lines WHERE bank_account_id=$1 AND matched_journal_line_id IS NULL AND ($2::date IS NULL OR txn_date >= $2) AND ($3::date IS NULL OR txn_date <= $3) AND ($4::date IS NULL OR txn_date > $4) ORDER BY txn_date, id`,
          [accountId, q.from ?? null, q.to ?? null, locked],
        )
      ).rows;
      const book = (await tx.query(`SELECT * FROM (${UNMATCHED_LEDGER}) u`, [b.ledger_account_id]))
        .rows;
      const pairs = autoMatch(
        stmt.map((s) => ({
          id: s.id,
          date: s.date,
          amount: BigInt(s.amount),
          description: s.description,
          reference: s.reference,
        })),
        book.map((x) => ({ id: x.id, date: x.date, amount: BigInt(x.amount), memo: x.memo })),
      );
      for (const p of pairs)
        await tx.query(
          `UPDATE bank_statement_lines SET matched_journal_line_id=$2, matched_at=$3, matched_by=$4 WHERE id=$1 AND matched_journal_line_id IS NULL`,
          [p.lineId, p.bookId, this.clock.now().toISOString(), a.userId],
        );
      if (pairs.length)
        await this.audit.record(tx, {
          module: 'accounting',
          action: 'statement_auto_matched',
          category: 'financial',
          entityType: 'bank_account',
          entityId: accountId,
          summary: `${pairs.length} statement lines matched automatically on ${b.name}`,
        });
      return { matched: pairs.length, stillUnmatched: stmt.length - pairs.length };
    });
  }

  async match(a: Actor, lineId: string, journalLineId: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const pre = await this.loadLine(tx, lineId);
      const b = await this.load(tx, pre.bank_account_id, true);
      const l = await this.loadLine(tx, lineId, true);
      if (l.matched_journal_line_id)
        throw fail('ALREADY_MATCHED', 409, 'This statement line is already matched');
      const locked = await this.lockedUntil(tx, b.id);
      if (locked && l.txn_d <= locked)
        throw fail(
          'PERIOD_RECONCILED',
          409,
          `Reconciliation is finished up to ${locked}. Reopen it to change matches before then`,
        );
      const j = (
        await tx.query(
          `SELECT jl.id, jl.account_id, jl.debit - jl.credit AS amount FROM journal_lines jl WHERE jl.id=$1`,
          [journalLineId],
        )
      ).rows[0];
      if (!j || j.account_id !== b.ledger_account_id)
        throw fail('NOT_ON_THIS_ACCOUNT', 422, 'That ledger line is not on this bank account');
      if (BigInt(j.amount) !== BigInt(l.amount))
        throw fail(
          'AMOUNT_MISMATCH',
          422,
          'The amounts differ. Only lines of exactly the same amount can be matched',
        );
      if (
        (
          await tx.query(`SELECT 1 FROM bank_statement_lines WHERE matched_journal_line_id=$1`, [
            journalLineId,
          ])
        ).rowCount
      )
        throw fail(
          'LEDGER_LINE_TAKEN',
          409,
          'That ledger line is already matched to another statement line',
        );
      await tx.query(
        `UPDATE bank_statement_lines SET matched_journal_line_id=$2, matched_at=$3, matched_by=$4 WHERE id=$1`,
        [lineId, journalLineId, this.clock.now().toISOString(), a.userId],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'statement_line_matched',
        category: 'financial',
        entityType: 'bank_statement_line',
        entityId: lineId,
        summary: `Statement line matched on ${b.name}`,
        changes: { amount: { from: null, to: String(l.amount) } },
      });
      return this.lineById(tx, lineId);
    });
  }

  async unmatch(a: Actor, lineId: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const pre = await this.loadLine(tx, lineId);
      const b = await this.load(tx, pre.bank_account_id, true);
      const l = await this.loadLine(tx, lineId, true);
      if (!l.matched_journal_line_id)
        throw fail('NOT_MATCHED', 409, 'This statement line is not matched');
      if (l.booked_entry_id)
        throw fail(
          'BOOKED_FROM_STATEMENT',
          409,
          'This line was booked from the statement. Reverse its journal entry instead',
        );
      const locked = await this.lockedUntil(tx, b.id);
      if (locked && l.txn_d <= locked)
        throw fail(
          'PERIOD_RECONCILED',
          409,
          `Reconciliation is finished up to ${locked}. Reopen it to change matches before then`,
        );
      await tx.query(
        `UPDATE bank_statement_lines SET matched_journal_line_id=NULL, matched_at=NULL, matched_by=NULL WHERE id=$1`,
        [lineId],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'statement_line_unmatched',
        category: 'financial',
        entityType: 'bank_statement_line',
        entityId: lineId,
        summary: `Statement line unmatched on ${b.name}`,
      });
      return this.lineById(tx, lineId);
    });
  }

  /**
   * A line on the statement that the books do not have (a bank charge, interest, a direct credit) is booked from the statement
   * itself against an account the person chooses, and matched at once.
   */
  async book(a: Actor, lineId: string, i: z.infer<typeof bookLineSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const pre = await this.loadLine(tx, lineId);
      const b = await this.load(tx, pre.bank_account_id, true);
      const l = await this.loadLine(tx, lineId, true);
      if (l.matched_journal_line_id)
        throw fail('ALREADY_MATCHED', 409, 'This statement line is already matched');
      const locked = await this.lockedUntil(tx, b.id);
      if (locked && l.txn_d <= locked)
        throw fail('PERIOD_RECONCILED', 409, `Reconciliation is finished up to ${locked}`);
      const x = (
        await tx.query(`SELECT id, code, type, is_active FROM accounts WHERE id=$1`, [i.accountId])
      ).rows[0];
      if (!x) throw fail('ACCOUNT_NOT_FOUND', 422, 'Account not found');
      if (!x.is_active) throw fail('ACCOUNT_INACTIVE', 422, `Account ${x.code} is inactive`);
      if (x.id === b.ledger_account_id)
        throw fail(
          'SAME_ACCOUNT',
          422,
          'Choose the account the money belongs to, not the bank account itself',
        );
      const control = (
        await tx.query(
          `SELECT 1 FROM account_mappings WHERE account_id=$1 AND key IN ('AR_CONTROL','AP_CONTROL')`,
          [x.id],
        )
      ).rowCount;
      if (control)
        throw fail(
          'CONTROL_ACCOUNT',
          422,
          'Receivable and payable accounts need a customer or supplier. Record a receipt or a payment instead',
        );
      const amount = BigInt(l.amount);
      const abs = amount < 0n ? -amount : amount;
      const entry = await this.posting.post(tx, a.tenantId, {
        entryDate: l.txn_d,
        sourceType: 'bank_statement_line',
        sourceId: lineId,
        currency: b.currency,
        memo: i.memo ?? `${l.description}${l.reference ? ` (${l.reference})` : ''}`.slice(0, 200),
        postedBy: a.userId,
        lines:
          amount < 0n
            ? [
                { accountCode: x.code, debit: abs },
                { accountCode: b.ledger_code, credit: abs },
              ]
            : [
                { accountCode: b.ledger_code, debit: abs },
                { accountCode: x.code, credit: abs },
              ],
      });
      const bankLine = (
        await tx.query(`SELECT id FROM journal_lines WHERE entry_id=$1 AND account_id=$2`, [
          entry.id,
          b.ledger_account_id,
        ])
      ).rows[0];
      await tx.query(
        `UPDATE bank_statement_lines SET matched_journal_line_id=$2, matched_at=$3, matched_by=$4, booked_entry_id=$5 WHERE id=$1`,
        [lineId, bankLine.id, this.clock.now().toISOString(), a.userId, entry.id],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'statement_line_booked',
        category: 'financial',
        entityType: 'bank_statement_line',
        entityId: lineId,
        summary: `Statement line booked to ${x.code} and matched`,
        changes: {
          amount: { from: null, to: String(l.amount) },
          account: { from: null, to: x.code },
        },
      });
      return this.lineById(tx, lineId);
    });
  }

  private async lineById(tx: Tx, id: string) {
    const r = await tx.query(
      `SELECT s.*, s.txn_date::text AS txn_d, je.entry_no, COALESCE(jl.memo, je.memo) AS matched_memo FROM bank_statement_lines s LEFT JOIN journal_lines jl ON jl.id = s.matched_journal_line_id LEFT JOIN journal_entries je ON je.id = jl.entry_id WHERE s.id=$1`,
      [id],
    );
    return lineView(r.rows[0]);
  }

  // ========================================================= reconciliation

  /** Works out where a reconciliation stands, from the books and the statement as they are now. */
  private async position(tx: Tx, b: any, asOf: string, statementBalance: bigint) {
    const ledgerBalance = BigInt(
      (
        await tx.query(
          `SELECT COALESCE(SUM(jl.debit - jl.credit),0) AS v FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE jl.account_id=$1 AND je.entry_date <= $2::date`,
          [b.ledger_account_id, asOf],
        )
      ).rows[0].v,
    );
    const outstanding = (
      await tx.query(
        `SELECT * FROM (${UNMATCHED_LEDGER}) u WHERE u.date::date <= $2::date ORDER BY u.date, u.entry_no`,
        [b.ledger_account_id, asOf],
      )
    ).rows;
    const unbooked = (
      await tx.query(
        `SELECT s.*, s.txn_date::text AS txn_d, NULL::bigint AS entry_no, NULL::text AS matched_memo FROM bank_statement_lines s WHERE s.bank_account_id=$1 AND s.matched_journal_line_id IS NULL AND s.txn_date <= $2::date ORDER BY s.txn_date, s.id`,
        [b.id, asOf],
      )
    ).rows;
    const ledgerUnmatched = outstanding.reduce((s, x) => s + BigInt(x.amount), 0n);
    const statementUnmatched = unbooked.reduce((s, x) => s + BigInt(x.amount), 0n);
    const matched = (
      await tx.query(
        `SELECT COUNT(*)::int AS n FROM bank_statement_lines WHERE bank_account_id=$1 AND matched_journal_line_id IS NOT NULL AND txn_date <= $2::date`,
        [b.id, asOf],
      )
    ).rows[0].n;
    const difference = reconciliationDifference({
      statementBalance,
      ledgerBalance,
      ledgerUnmatched,
      statementUnmatched,
    });
    return {
      statementBalance: statementBalance.toString(),
      ledgerBalance: ledgerBalance.toString(),
      matchedLines: matched,
      outstandingLedger: { total: ledgerUnmatched.toString(), lines: outstanding.map(ledgerView) },
      unbookedStatement: { total: statementUnmatched.toString(), lines: unbooked.map(lineView) },
      adjustedBankBalance: (statementBalance + ledgerUnmatched).toString(),
      adjustedBookBalance: (ledgerBalance + statementUnmatched).toString(),
      difference: difference.toString(),
      balanced: difference === 0n,
    };
  }

  private async reconView(tx: Tx, id: string) {
    const r = (
      await tx.query(
        `SELECT r.*, r.as_of::text AS as_of_d FROM bank_reconciliations r WHERE r.id=$1`,
        [id],
      )
    ).rows[0];
    if (!r) throw fail('RECONCILIATION_NOT_FOUND', 404, 'Reconciliation not found');
    const b = await this.load(tx, r.bank_account_id);
    return {
      id: r.id,
      bankAccount: { id: b.id, name: b.name },
      asOf: r.as_of_d,
      status: r.status,
      note: r.note,
      finishedAt: r.finished_at,
      reopenedCount: r.reopened_count,
      ...(await this.position(tx, b, r.as_of_d, BigInt(r.statement_balance))),
    };
  }

  async createReconciliation(a: Actor, accountId: string, i: z.infer<typeof reconciliationSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const b = await this.load(tx, accountId, true);
      const locked = await this.lockedUntil(tx, accountId);
      if (locked && i.asOf <= locked)
        throw fail(
          'ALREADY_RECONCILED',
          409,
          `Reconciliation is already finished up to ${locked}. Choose a later date`,
        );
      if (i.asOf > this.today())
        throw fail('FUTURE_DATE', 422, 'A reconciliation cannot be dated in the future');
      if (
        (
          await tx.query(
            `SELECT 1 FROM bank_reconciliations WHERE bank_account_id=$1 AND status='draft'`,
            [accountId],
          )
        ).rowCount
      )
        throw fail(
          'DRAFT_EXISTS',
          409,
          'There is already a reconciliation in progress for this account. Finish or change it',
        );
      const id = randomUUID();
      await tx.query(
        `INSERT INTO bank_reconciliations (id, tenant_id, bank_account_id, as_of, statement_balance, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, a.tenantId, accountId, i.asOf, i.statementBalance, i.note ?? null, a.userId],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'reconciliation_started',
        category: 'financial',
        entityType: 'bank_reconciliation',
        entityId: id,
        summary: `Reconciliation of ${b.name} to ${i.asOf} started`,
        changes: { statementBalance: { from: null, to: i.statementBalance } },
      });
      return this.reconView(tx, id);
    });
  }

  async updateReconciliation(a: Actor, id: string, i: z.infer<typeof updateReconciliationSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = (
        await tx.query(
          `SELECT *, as_of::text AS as_of_d FROM bank_reconciliations WHERE id=$1 FOR UPDATE`,
          [id],
        )
      ).rows[0];
      if (!r) throw fail('RECONCILIATION_NOT_FOUND', 404, 'Reconciliation not found');
      if (r.status !== 'draft')
        throw fail(
          'NOT_A_DRAFT',
          409,
          'A finished reconciliation cannot be changed. Reopen it first',
        );
      const asOf = i.asOf ?? r.as_of_d;
      const locked = await this.lockedUntil(tx, r.bank_account_id);
      if (locked && asOf <= locked)
        throw fail('ALREADY_RECONCILED', 409, `Reconciliation is already finished up to ${locked}`);
      if (asOf > this.today())
        throw fail('FUTURE_DATE', 422, 'A reconciliation cannot be dated in the future');
      await tx.query(
        `UPDATE bank_reconciliations SET as_of=$2, statement_balance=$3, note=$4, updated_at=$5 WHERE id=$1`,
        [
          id,
          asOf,
          i.statementBalance ?? r.statement_balance,
          i.note === undefined ? r.note : i.note,
          this.clock.now().toISOString(),
        ],
      );
      return this.reconView(tx, id);
    });
  }

  getReconciliation(a: Actor, id: string) {
    return this.db.forTenant(a.tenantId, (tx) => this.reconView(tx, id));
  }

  async listReconciliations(a: Actor, accountId: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      await this.load(tx, accountId);
      const r = await tx.query(
        `SELECT id, as_of::text AS as_of, statement_balance, status, finished_at, reopened_count FROM bank_reconciliations WHERE bank_account_id=$1 ORDER BY as_of DESC, created_at DESC`,
        [accountId],
      );
      return {
        reconciliations: r.rows.map((x) => ({
          id: x.id,
          asOf: x.as_of,
          statementBalance: String(x.statement_balance),
          status: x.status,
          finishedAt: x.finished_at,
          reopenedCount: x.reopened_count,
        })),
      };
    });
  }

  /** Finishing needs the difference to be exactly zero, recomputed now. Nothing is saved as "finished" while the books and the bank disagree. */
  async finish(a: Actor, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = (
        await tx.query(
          `SELECT *, as_of::text AS as_of_d FROM bank_reconciliations WHERE id=$1 FOR UPDATE`,
          [id],
        )
      ).rows[0];
      if (!r) throw fail('RECONCILIATION_NOT_FOUND', 404, 'Reconciliation not found');
      if (r.status !== 'draft')
        throw fail('NOT_A_DRAFT', 409, 'This reconciliation is already finished');
      const b = await this.load(tx, r.bank_account_id, true);
      const pos = await this.position(tx, b, r.as_of_d, BigInt(r.statement_balance));
      if (pos.unbookedStatement.lines.length)
        throw fail(
          'UNBOOKED_BANK_ITEMS',
          409,
          `${pos.unbookedStatement.lines.length} line(s) on the statement are not in the books yet (bank charges, interest, direct credits). Book or match them first`,
        );
      if (!pos.balanced)
        throw fail(
          'NOT_BALANCED',
          409,
          `The books and the statement still differ by ${pos.difference} kobo. Match or book the remaining lines first`,
        );
      await tx.query(
        `UPDATE bank_reconciliations SET status='finished', finished_at=$2, finished_by=$3, updated_at=$2 WHERE id=$1`,
        [id, this.clock.now().toISOString(), a.userId],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'reconciliation_finished',
        category: 'financial',
        entityType: 'bank_reconciliation',
        entityId: id,
        summary: `Reconciliation of ${b.name} to ${r.as_of_d} finished`,
        changes: { statementBalance: { from: null, to: String(r.statement_balance) } },
      });
      return this.reconView(tx, id);
    });
  }

  /** Only the latest finished reconciliation can be reopened, so the record stays a straight line. */
  async reopen(a: Actor, id: string, reason?: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = (
        await tx.query(
          `SELECT *, as_of::text AS as_of_d FROM bank_reconciliations WHERE id=$1 FOR UPDATE`,
          [id],
        )
      ).rows[0];
      if (!r) throw fail('RECONCILIATION_NOT_FOUND', 404, 'Reconciliation not found');
      if (r.status !== 'finished')
        throw fail('NOT_FINISHED', 409, 'This reconciliation is not finished');
      await this.load(tx, r.bank_account_id, true);
      const latest = (
        await tx.query(
          `SELECT id FROM bank_reconciliations WHERE bank_account_id=$1 AND status='finished' ORDER BY as_of DESC LIMIT 1`,
          [r.bank_account_id],
        )
      ).rows[0];
      if (latest.id !== id)
        throw fail(
          'NOT_THE_LATEST',
          409,
          'Only the most recent finished reconciliation can be reopened',
        );
      if (
        (
          await tx.query(
            `SELECT 1 FROM bank_reconciliations WHERE bank_account_id=$1 AND status='draft'`,
            [r.bank_account_id],
          )
        ).rowCount
      )
        throw fail('DRAFT_EXISTS', 409, 'Another reconciliation is in progress for this account');
      await tx.query(
        `UPDATE bank_reconciliations SET status='draft', finished_at=NULL, finished_by=NULL, reopened_count=reopened_count+1, updated_at=$2 WHERE id=$1`,
        [id, this.clock.now().toISOString()],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'reconciliation_reopened',
        category: 'financial',
        entityType: 'bank_reconciliation',
        entityId: id,
        summary: `Reconciliation to ${r.as_of_d} reopened${reason ? `: ${reason}` : ''}`,
      });
      return this.reconView(tx, id);
    });
  }

  // ================================================================ transfers

  private async cashOrBank(tx: Tx, id: string) {
    const x = (
      await tx.query(`SELECT id, code, name, type, subtype, is_active FROM accounts WHERE id=$1`, [
        id,
      ])
    ).rows[0];
    if (!x) throw fail('ACCOUNT_NOT_FOUND', 422, 'Account not found');
    if (x.type !== 'asset' || (x.subtype !== 'cash' && x.subtype !== 'bank'))
      throw fail('NOT_CASH_OR_BANK', 422, `Account ${x.code} is not a cash or bank account`);
    if (!x.is_active) throw fail('ACCOUNT_INACTIVE', 422, `Account ${x.code} is inactive`);
    return x;
  }

  /** Moves money between our own cash and bank accounts as one balanced entry (ACC-085). */
  async transfer(a: Actor, i: z.infer<typeof transferSchema>, idempotencyKey?: string) {
    return retryOnKeyRace(idempotencyKey, () =>
      this.db.forTenant(a.tenantId, async (tx) => {
        if (idempotencyKey) {
          const again = (
            await tx.query(`SELECT id FROM transfers WHERE idempotency_key=$1`, [idempotencyKey])
          ).rows[0];
          if (again) return this.transferView(tx, again.id);
        }
        const amount = BigInt(i.amount);
        if (amount <= 0n) throw fail('INVALID_AMOUNT', 422, 'The amount must be above zero');
        if (i.fromAccountId === i.toAccountId)
          throw fail('SAME_ACCOUNT', 422, 'Choose two different accounts');
        const [from, to] = [
          await this.cashOrBank(tx, i.fromAccountId),
          await this.cashOrBank(tx, i.toAccountId),
        ];
        const id = randomUUID();
        const number = await nextNumber(tx, a.tenantId, 'transfer', 'TRF-');
        const entry = await this.posting.post(tx, a.tenantId, {
          entryDate: i.date,
          sourceType: 'transfer',
          sourceId: id,
          currency: 'NGN',
          memo: `Transfer ${number}: ${from.name} to ${to.name}${i.reference ? ` (${i.reference})` : ''}`,
          postedBy: a.userId,
          lines: [
            { accountCode: to.code, debit: amount },
            { accountCode: from.code, credit: amount },
          ],
        });
        await tx.query(
          `INSERT INTO transfers (id, tenant_id, number, transfer_date, from_account_id, to_account_id, amount, reference, entry_id, idempotency_key, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [
            id,
            a.tenantId,
            number,
            i.date,
            from.id,
            to.id,
            amount.toString(),
            i.reference ?? null,
            entry.id,
            idempotencyKey ?? null,
            a.userId,
          ],
        );
        await this.audit.record(tx, {
          module: 'accounting',
          action: 'transfer_recorded',
          category: 'financial',
          entityType: 'transfer',
          entityId: id,
          summary: `Transfer ${number}: ${from.name} to ${to.name}`,
          changes: { amount: { from: null, to: amount.toString() } },
        });
        return this.transferView(tx, id);
      }),
    );
  }

  private async transferView(tx: Tx, id: string) {
    const t = (
      await tx.query(
        `SELECT t.*, t.transfer_date::text AS d, f.name AS from_name, f.code AS from_code, o.name AS to_name, o.code AS to_code FROM transfers t JOIN accounts f ON f.id = t.from_account_id AND f.tenant_id = t.tenant_id JOIN accounts o ON o.id = t.to_account_id AND o.tenant_id = t.tenant_id WHERE t.id=$1`,
        [id],
      )
    ).rows[0];
    if (!t) throw fail('TRANSFER_NOT_FOUND', 404, 'Transfer not found');
    return {
      id: t.id,
      number: t.number,
      date: t.d,
      from: { id: t.from_account_id, code: t.from_code, name: t.from_name },
      to: { id: t.to_account_id, code: t.to_code, name: t.to_name },
      amount: String(t.amount),
      reference: t.reference,
      entryId: t.entry_id,
    };
  }

  async listTransfers(a: Actor, q: { limit?: number; offset?: number }) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT id FROM transfers ORDER BY transfer_date DESC, created_at DESC LIMIT $1 OFFSET $2`,
        [Math.min(q.limit ?? 50, 200), q.offset ?? 0],
      );
      return { transfers: await Promise.all(r.rows.map((x) => this.transferView(tx, x.id))) };
    });
  }

  // =========================================================== cash and bank

  /** Every cash and bank account with its ledger balance. */
  async cashAndBank(a: Actor) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      await this.ensureDefault(tx, a.tenantId);
      const r = await tx.query(
        `SELECT x.id, x.code, x.name, x.subtype, x.is_active, b.id AS bank_account_id, COALESCE((SELECT SUM(debit - credit) FROM journal_lines WHERE account_id = x.id),0) AS balance
           FROM accounts x LEFT JOIN bank_accounts b ON b.ledger_account_id = x.id AND b.tenant_id = x.tenant_id WHERE x.type='asset' AND x.subtype IN ('cash','bank') ORDER BY x.code`,
      );
      const rows = r.rows.map((x) => ({
        accountId: x.id,
        code: x.code,
        name: x.name,
        kind: x.subtype,
        active: x.is_active,
        bankAccountId: x.bank_account_id,
        balance: String(x.balance),
      }));
      return { accounts: rows, total: rows.reduce((s, x) => s + BigInt(x.balance), 0n).toString() };
    });
  }

  /** The cash book or bank book (ACC-084): every movement on the account with a running balance. It is the ledger, so it matches it. */
  async cashBook(a: Actor, accountId: string, from?: string, to?: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const x = await this.cashOrBank(tx, accountId).catch(() => {
        throw fail('NOT_CASH_OR_BANK', 404, 'Cash or bank account not found');
      });
      const opening = from
        ? BigInt(
            (
              await tx.query(
                `SELECT COALESCE(SUM(jl.debit - jl.credit),0) AS v FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE jl.account_id=$1 AND je.entry_date < $2::date`,
                [accountId, from],
              )
            ).rows[0].v,
          )
        : 0n;
      const r = await tx.query(
        `SELECT je.entry_date::text AS date, je.entry_no, je.source_type, COALESCE(jl.memo, je.memo) AS memo, je.reversal_of_id IS NOT NULL AS reversal, jl.debit, jl.credit
           FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
          WHERE jl.account_id=$1 AND ($2::date IS NULL OR je.entry_date >= $2::date) AND ($3::date IS NULL OR je.entry_date <= $3::date)
          ORDER BY je.entry_date, je.entry_no, jl.line_no`,
        [accountId, from ?? null, to ?? null],
      );
      let bal = opening;
      let received = 0n;
      let paid = 0n;
      const rows = r.rows.map((l) => {
        bal += BigInt(l.debit) - BigInt(l.credit);
        received += BigInt(l.debit);
        paid += BigInt(l.credit);
        return {
          date: l.date,
          entryNo: Number(l.entry_no),
          type: l.source_type,
          memo: l.memo,
          reversal: l.reversal,
          received: String(l.debit),
          paid: String(l.credit),
          balance: bal.toString(),
        };
      });
      return {
        account: { id: x.id, code: x.code, name: x.name },
        from: from ?? null,
        to: to ?? null,
        openingBalance: opening.toString(),
        totalReceived: received.toString(),
        totalPaid: paid.toString(),
        closingBalance: bal.toString(),
        rows,
      };
    });
  }
}
