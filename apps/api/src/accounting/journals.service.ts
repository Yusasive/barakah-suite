import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { journalSchema } from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../common/clock.js';
import { PostingEngine } from '../core/ledger/posting.engine.js';
import { DbService } from '../db/db.service.js';
import { currentContext } from '../common/request-context.js';
import { type WorkflowActor, WorkflowService } from '../workflow/workflow.service.js';
import { fail, lagosDate, likePattern, nextNumber } from './shared.js';
import type { Actor } from './sales.service.js';

/** The books as entries: every posting in the company, newest first, and manual journals for adjustments the documents cannot make. */
@Injectable()
export class JournalsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(PostingEngine) private readonly posting: PostingEngine,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(WorkflowService) private readonly wf: WorkflowService,
  ) {}

  private wfActor(a: Actor): WorkflowActor {
    const c = currentContext();
    return {
      userId: a.userId,
      tenantId: a.tenantId,
      permissions: c?.permissions ?? new Set(),
      branchScope: c?.branchScope ?? 'all',
      roleId: c?.roleId,
      roleKey: c?.roleKey,
    };
  }

  async list(
    tenantId: string,
    q: { search?: string; from?: string; to?: string; limit?: number; offset?: number },
  ) {
    const limit = Math.min(q.limit ?? 20, 100);
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT e.id, e.entry_no, e.entry_date::text AS d, e.source_type, e.memo, e.reversal_of_id,
                (SELECT COALESCE(SUM(debit),0) FROM journal_lines WHERE entry_id = e.id) AS total
           FROM journal_entries e
          WHERE ($1::text IS NULL OR e.memo ILIKE $1 OR e.source_type ILIKE $1 OR e.entry_no::text = $4)
            AND ($2::date IS NULL OR e.entry_date >= $2::date) AND ($3::date IS NULL OR e.entry_date <= $3::date)
          ORDER BY e.entry_date DESC, e.entry_no DESC LIMIT $5 OFFSET $6`,
        [
          likePattern(q.search),
          q.from ?? null,
          q.to ?? null,
          q.search?.trim() ?? '',
          limit + 1,
          q.offset ?? 0,
        ],
      );
      return {
        entries: r.rows.slice(0, limit).map((x) => ({
          id: x.id as string,
          number: Number(x.entry_no),
          date: x.d as string,
          source: x.source_type as string,
          memo: (x.memo as string | null) ?? null,
          reversal: x.reversal_of_id !== null,
          total: String(x.total),
        })),
        more: r.rows.length > limit,
      };
    });
  }

  async get(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const e = (
        await tx.query(
          `SELECT e.id, e.entry_no, e.entry_date::text AS d, e.source_type, e.memo, e.reversal_of_id, u.name AS by,
                (SELECT r.id FROM journal_entries r WHERE r.reversal_of_id = e.id) AS reversed_by,
                (SELECT m.id FROM manual_journals m WHERE m.entry_id = e.id) AS journal_id FROM journal_entries e LEFT JOIN users u ON u.id = e.posted_by WHERE e.id=$1`,
          [id],
        )
      ).rows[0];
      if (!e) throw fail('ENTRY_NOT_FOUND', 404, 'Entry not found');
      const l = await tx.query(
        `SELECT l.line_no, a.code, a.name, l.debit, l.credit, l.memo, c.name AS contact
           FROM journal_lines l JOIN accounts a ON a.id = l.account_id LEFT JOIN contacts c ON c.id = l.contact_id AND c.tenant_id = l.tenant_id
          WHERE l.entry_id=$1 ORDER BY l.line_no`,
        [id],
      );
      return {
        id: e.id as string,
        number: Number(e.entry_no),
        date: e.d as string,
        source: e.source_type as string,
        memo: (e.memo as string | null) ?? null,
        postedBy: (e.by as string | null) ?? null,
        journalId: (e.journal_id as string | null) ?? null,
        reversedBy: (e.reversed_by as string | null) ?? null,
        /** Only a manual journal can be reversed here; documents are cancelled or credited from their own page. */
        reversible: e.source_type === 'manual_journal' && !e.reversal_of_id && !e.reversed_by,
        lines: l.rows.map((x) => ({
          code: x.code as string,
          account: x.name as string,
          debit: String(x.debit),
          credit: String(x.credit),
          memo: (x.memo as string | null) ?? null,
          contact: (x.contact as string | null) ?? null,
        })),
      };
    });
  }

  // ------------------------------------------------- manual journals (documents)

  private async docView(tx: import('../db/db.service.js').Tx, id: string) {
    const j = (
      await tx.query(
        `SELECT m.*, m.entry_date::text AS d, w.state, w.version AS wf_version, w.required_approvals, u.name AS by,
                e.entry_no AS rev_no, e.memo AS rev_memo
           FROM manual_journals m JOIN workflow_instances w ON w.id = m.workflow_id JOIN users u ON u.id = m.created_by
           LEFT JOIN journal_entries e ON e.id = m.reverses_entry_id AND e.tenant_id = m.tenant_id
          WHERE m.id=$1`,
        [id],
      )
    ).rows[0];
    if (!j) throw fail('JOURNAL_NOT_FOUND', 404, 'Journal not found');
    // a reversal shows the mirror of the entry it undoes
    const raw: Array<{ accountId: string; debit?: string; credit?: string; memo?: string }> =
      j.reverses_entry_id
        ? (
            await tx.query(
              `SELECT account_id, debit, credit, memo FROM journal_lines WHERE entry_id=$1 ORDER BY line_no`,
              [j.reverses_entry_id],
            )
          ).rows.map((l) => ({
            accountId: l.account_id as string,
            debit: String(l.credit),
            credit: String(l.debit),
            memo: (l.memo as string | null) ?? undefined,
          }))
        : (j.lines ?? []);
    const accts = new Map(
      (
        await tx.query(`SELECT id, code, name FROM accounts WHERE id = ANY($1::uuid[])`, [
          raw.map((l) => l.accountId),
        ])
      ).rows.map((a) => [a.id as string, a]),
    );
    const lines = raw.map((l) => ({
      accountId: l.accountId,
      code: accts.get(l.accountId)?.code as string,
      account: accts.get(l.accountId)?.name as string,
      debit: l.debit && l.debit !== '0' ? l.debit : '0',
      credit: l.credit && l.credit !== '0' ? l.credit : '0',
      memo: l.memo ?? null,
    }));
    return {
      id: j.id as string,
      number: j.number as string,
      date: j.d as string,
      memo: j.memo as string,
      state: j.state as string,
      workflowId: j.workflow_id as string,
      createdBy: { id: j.created_by as string, name: j.by as string },
      entryId: (j.entry_id as string | null) ?? null,
      reverses: j.reverses_entry_id
        ? {
            id: j.reverses_entry_id as string,
            number: Number(j.rev_no),
            memo: j.rev_memo as string | null,
          }
        : null,
      lines,
      total: lines.reduce((t, l) => t + BigInt(l.debit), 0n).toString(),
    };
  }

  getDoc(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, (tx) => this.docView(tx, id));
  }

  /** Journals that are not yet in the books, and recent posted ones: what is waiting, and on whom. */
  async listDocs(tenantId: string, q: { limit?: number; offset?: number }) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT m.id, m.number, m.entry_date::text AS d, m.memo, w.state, u.name AS by, m.reverses_entry_id IS NOT NULL AS is_reversal,
                (SELECT COALESCE(SUM((l->>'debit')::bigint),0) FROM jsonb_array_elements(COALESCE(m.lines,'[]'::jsonb)) l) AS total
           FROM manual_journals m JOIN workflow_instances w ON w.id = m.workflow_id JOIN users u ON u.id = m.created_by
          ORDER BY m.created_at DESC, m.id LIMIT $1 OFFSET $2`,
        [Math.min(q.limit ?? 20, 100), q.offset ?? 0],
      );
      return {
        journals: r.rows.map((x) => ({
          id: x.id as string,
          number: x.number as string,
          date: x.d as string,
          memo: x.memo as string,
          state: x.state as string,
          by: x.by as string,
          reversal: x.is_reversal as boolean,
          total: String(x.total),
        })),
      };
    });
  }

  /** Accounts must be live, and each line one-sided; the entry must balance. Same rules the ledger enforces, said before anyone is asked to approve. */
  private async cleanLines(tx: import('../db/db.service.js').Tx, i: z.infer<typeof journalSchema>) {
    let debits = 0n;
    let credits = 0n;
    const ids = [...new Set(i.lines.map((l) => l.accountId))];
    const live = new Set(
      (
        await tx.query(
          `SELECT id FROM accounts WHERE id = ANY($1::uuid[]) AND is_active AND subtype IS DISTINCT FROM 'header'`,
          [ids],
        )
      ).rows.map((x) => x.id as string),
    );
    const lines = i.lines.map((l, n) => {
      const d = BigInt(l.debit ?? 0);
      const c = BigInt(l.credit ?? 0);
      if (d > 0n === c > 0n)
        throw fail(
          'INVALID_AMOUNT',
          422,
          `Line ${n + 1}: use either a debit or a credit, above zero`,
        );
      if (!live.has(l.accountId))
        throw fail(
          'ACCOUNT_NOT_FOUND',
          422,
          `Line ${n + 1}: choose an active account that can be posted to`,
        );
      debits += d;
      credits += c;
      return {
        accountId: l.accountId,
        ...(d > 0n ? { debit: d.toString() } : { credit: c.toString() }),
        ...(l.memo ? { memo: l.memo } : {}),
      };
    });
    if (debits !== credits)
      throw fail('UNBALANCED_ENTRY', 422, `Debits (${debits}) must equal credits (${credits})`);
    return { lines, total: debits };
  }

  private checkDate(date: string) {
    if (date > lagosDate(this.clock.now()))
      throw fail('FUTURE_DATE', 422, 'A journal cannot be dated in the future');
  }

  /** A draft. It reaches the books only after someone else approves it and it is posted. */
  async create(a: Actor, i: z.infer<typeof journalSchema>) {
    this.checkDate(i.date);
    return this.db.forTenant(a.tenantId, async (tx) => {
      const { lines, total } = await this.cleanLines(tx, i);
      const id = randomUUID();
      const number = await nextNumber(tx, a.tenantId, 'journal', 'JE-');
      const w = await this.wf.create(tx, a, {
        docType: 'journal',
        docId: id,
        title: `${number}: ${i.memo}`,
        amount: total,
      });
      await tx.query(
        `INSERT INTO manual_journals (id, tenant_id, number, entry_date, memo, lines, workflow_id, created_by) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8)`,
        [id, a.tenantId, number, i.date, i.memo, JSON.stringify(lines), w.id, a.userId],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'journal_drafted',
        category: 'financial',
        entityType: 'manual_journal',
        entityId: id,
        summary: `Manual journal ${number} drafted: ${i.memo}`,
        changes: { total: { from: null, to: total.toString() } },
      });
      return this.docView(tx, id);
    });
  }

  /** Only the author, and only while it is a draft (a rejected one is reopened first). */
  async update(a: Actor, id: string, i: z.infer<typeof journalSchema>) {
    this.checkDate(i.date);
    return this.db.forTenant(a.tenantId, async (tx) => {
      const j = (
        await tx.query(
          `SELECT m.*, w.state FROM manual_journals m JOIN workflow_instances w ON w.id = m.workflow_id WHERE m.id=$1 FOR UPDATE OF m`,
          [id],
        )
      ).rows[0];
      if (!j) throw fail('JOURNAL_NOT_FOUND', 404, 'Journal not found');
      if (j.created_by !== a.userId)
        throw fail('NOT_YOURS', 403, 'Only the person who wrote a journal can change it');
      if (j.state !== 'draft') throw fail('NOT_A_DRAFT', 409, 'Only a draft can be changed');
      if (j.reverses_entry_id)
        throw fail(
          'REVERSAL_FIXED',
          409,
          'A reversal copies the entry it undoes. Change its date or reason by cancelling it and starting again',
        );
      const { lines, total } = await this.cleanLines(tx, i);
      await tx.query(
        `UPDATE manual_journals SET entry_date=$2, memo=$3, lines=$4::jsonb WHERE id=$1`,
        [id, i.date, i.memo, JSON.stringify(lines)],
      );
      await tx.query(`UPDATE workflow_instances SET title=$2, amount=$3 WHERE id=$1`, [
        j.workflow_id,
        `${j.number}: ${i.memo}`,
        total.toString(),
      ]);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'journal_edited',
        category: 'financial',
        entityType: 'manual_journal',
        entityId: id,
        summary: `Manual journal ${j.number} edited`,
      });
      return this.docView(tx, id);
    });
  }

  /** Starts a reversal of a manual journal that is in the books. It is a draft like any journal, and needs approval too. */
  async reverse(a: Actor, entryId: string, i: { date?: string; reason: string }) {
    const date = i.date ?? lagosDate(this.clock.now());
    this.checkDate(date);
    return this.db.forTenant(a.tenantId, async (tx) => {
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`reverse:${entryId}`]);
      const e = (
        await tx.query(
          `SELECT id, entry_no, source_type, reversal_of_id FROM journal_entries WHERE id=$1`,
          [entryId],
        )
      ).rows[0];
      if (!e) throw fail('ENTRY_NOT_FOUND', 404, 'Entry not found');
      if (e.source_type !== 'manual_journal')
        throw fail(
          'NOT_A_MANUAL_JOURNAL',
          409,
          'Only a manual journal can be reversed here. Cancel or credit a document from its own page',
        );
      if (e.reversal_of_id)
        throw fail(
          'CANNOT_REVERSE_REVERSAL',
          409,
          'A reversal cannot be reversed. Write a new journal instead',
        );
      const busy = await tx.query(
        `SELECT 1 FROM journal_entries r WHERE r.reversal_of_id=$1
         UNION ALL SELECT 1 FROM manual_journals m JOIN workflow_instances w ON w.id = m.workflow_id
          WHERE m.reverses_entry_id=$1 AND w.state NOT IN ('rejected','cancelled')`,
        [entryId],
      );
      if (busy.rowCount)
        throw fail(
          'ALREADY_REVERSED',
          409,
          'This entry has already been reversed, or a reversal is waiting for approval',
        );
      const id = randomUUID();
      const number = await nextNumber(tx, a.tenantId, 'journal', 'JE-');
      const total = BigInt(
        (
          await tx.query(
            `SELECT COALESCE(SUM(debit),0) AS t FROM journal_lines WHERE entry_id=$1`,
            [entryId],
          )
        ).rows[0].t,
      );
      const memo = `Reversal of entry ${e.entry_no}: ${i.reason}`.slice(0, 300);
      const w = await this.wf.create(tx, a, {
        docType: 'journal',
        docId: id,
        title: `${number}: ${memo}`,
        amount: total,
      });
      await tx.query(
        `INSERT INTO manual_journals (id, tenant_id, number, entry_date, memo, reverses_entry_id, workflow_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, a.tenantId, number, date, memo, entryId, w.id, a.userId],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'journal_reversal_drafted',
        category: 'financial',
        entityType: 'manual_journal',
        entityId: id,
        summary: `Reversal of entry ${e.entry_no} drafted: ${i.reason}`,
      });
      return this.docView(tx, id);
    });
  }

  /** The last step: once approved, put it in the books. The workflow refuses unless it is approved. */
  async post(a: Actor, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const j = (
        await tx.query(
          `SELECT m.*, m.entry_date::text AS d FROM manual_journals m WHERE m.id=$1 FOR UPDATE`,
          [id],
        )
      ).rows[0];
      if (!j) throw fail('JOURNAL_NOT_FOUND', 404, 'Journal not found');
      if (j.entry_id) throw fail('ALREADY_POSTED', 409, 'This journal is already in the books');
      this.checkDate(j.d);
      await this.wf.transitionSystem(tx, a.tenantId, j.workflow_id, 'post'); // refuses unless approved
      let entryId: string;
      if (j.reverses_entry_id) {
        entryId = (
          await this.posting.reverse(tx, a.tenantId, j.reverses_entry_id, {
            entryDate: j.d,
            memo: j.memo,
            postedBy: a.userId,
          })
        ).id;
      } else {
        const lines = j.lines as Array<{
          accountId: string;
          debit?: string;
          credit?: string;
          memo?: string;
        }>;
        const codes = new Map(
          (
            await tx.query(
              `SELECT id, code FROM accounts WHERE id = ANY($1::uuid[]) AND is_active`,
              [[...new Set(lines.map((l) => l.accountId))]],
            )
          ).rows.map((x) => [x.id as string, x.code as string]),
        );
        entryId = (
          await this.posting.post(tx, a.tenantId, {
            entryDate: j.d,
            sourceType: 'manual_journal',
            sourceId: id,
            currency: 'NGN',
            memo: `${j.number}: ${j.memo}`,
            postedBy: a.userId,
            lines: lines.map((l, n) => {
              const code = codes.get(l.accountId);
              if (!code)
                throw fail(
                  'ACCOUNT_NOT_FOUND',
                  422,
                  `Line ${n + 1}: that account is no longer active`,
                );
              return {
                accountCode: code,
                ...(l.debit ? { debit: BigInt(l.debit) } : {}),
                ...(l.credit ? { credit: BigInt(l.credit) } : {}),
                memo: l.memo,
              };
            }),
          })
        ).id;
      }
      await tx.query(`UPDATE manual_journals SET entry_id=$2, posted_at=$3 WHERE id=$1`, [
        id,
        entryId,
        this.clock.now().toISOString(),
      ]);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'journal_posted',
        category: 'financial',
        entityType: 'manual_journal',
        entityId: id,
        summary: `Manual journal ${j.number} posted: ${j.memo}`,
      });
      return this.docView(tx, id);
    });
  }
}
