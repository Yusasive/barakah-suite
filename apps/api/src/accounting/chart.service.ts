import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { ACCOUNT_TYPES, type accountSchema, type updateAccountSchema } from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { csvRow } from '../audit/csv.js';
import { DbService, type Tx } from '../db/db.service.js';
import { parseCsv } from './banking.logic.js';
import { fail } from './shared.js';

type Type = (typeof ACCOUNT_TYPES)[number];
/** Money an account holds, the natural way round: assets and expenses grow with debits, the rest with credits. */
const debitNormal = (t: string) => t === 'asset' || t === 'expense';
export const IMPORT_MAX_ACCOUNTS = 500;

export interface ImportAccountRow {
  line: number;
  code: string;
  name: string;
  status: 'ok' | 'invalid' | 'duplicate';
  reason?: string;
}

interface Row {
  id: string;
  code: string;
  name: string;
  type: Type;
  parent_id: string | null;
  is_active: boolean;
  is_system: boolean;
  flags: { header?: boolean } | null;
}

/**
 * The chart of accounts: every account the company posts to, grouped under headings. Balances come straight from the ledger, so
 * they are always what has been posted (the ledger refuses an entry whose debits and credits differ).
 */
@Injectable()
export class ChartService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private async all(tx: Tx): Promise<Row[]> {
    return (
      await tx.query(
        `SELECT id, code, name, type, parent_id, is_active, is_system, flags FROM accounts ORDER BY code`,
      )
    ).rows as Row[];
  }

  /** The whole chart with each account's balance and the total of everything under a heading. */
  async tree(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const rows = await this.all(tx);
      const sums = new Map<string, { d: bigint; c: bigint }>();
      for (const r of (
        await tx.query(
          `SELECT account_id, COALESCE(SUM(debit),0) AS d, COALESCE(SUM(credit),0) AS c FROM journal_lines GROUP BY account_id`,
        )
      ).rows)
        sums.set(r.account_id, { d: BigInt(r.d), c: BigInt(r.c) });
      const mapped = new Set(
        (await tx.query(`SELECT account_id FROM account_mappings`)).rows.map(
          (r) => r.account_id as string,
        ),
      );
      const kids = new Map<string, Row[]>();
      for (const r of rows)
        if (r.parent_id) kids.set(r.parent_id, [...(kids.get(r.parent_id) ?? []), r]);
      const own = (r: Row) => {
        const s = sums.get(r.id) ?? { d: 0n, c: 0n };
        return debitNormal(r.type) ? s.d - s.c : s.c - s.d;
      };
      const rolled = (r: Row): bigint =>
        (kids.get(r.id) ?? []).reduce((t, k) => t + rolled(k), own(r));
      return {
        accounts: rows.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          type: r.type,
          parentId: r.parent_id,
          isActive: r.is_active,
          isSystem: r.is_system,
          isGroup: Boolean(r.flags?.header),
          /** Posted to already, so its code can no longer change. */
          hasPostings: sums.has(r.id),
          /** Used by the system to find the right account for a kind of posting. */
          isMapped: mapped.has(r.id),
          balance: own(r).toString(),
          total: rolled(r).toString(),
        })),
      };
    });
  }

  /** The account a kind of posting uses (AR_CONTROL: accounts receivable), as the company has set it up. */
  async mapped(tenantId: string, key: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = (
        await tx.query(
          `SELECT a.code, a.name FROM account_mappings m JOIN accounts a ON a.id = m.account_id AND a.tenant_id = m.tenant_id WHERE m.key = $1`,
          [key],
        )
      ).rows[0];
      return r ? { code: r.code as string, name: r.name as string } : null;
    });
  }

  /** Active accounts of one kind that can be posted to (not headings): what a dropdown on a document offers. */
  async postable(tenantId: string, ...types: Type[]) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT id, code, name, type FROM accounts WHERE type = ANY($1::text[]) AND is_active AND NOT COALESCE((flags->>'header')::boolean, false) ORDER BY code`,
        [types],
      );
      return {
        accounts: r.rows.map((x) => ({
          id: x.id as string,
          code: x.code as string,
          name: x.name as string,
          type: x.type as string,
        })),
      };
    });
  }

  private async load(tx: Tx, id: string): Promise<Row> {
    const r = (
      await tx.query(
        `SELECT id, code, name, type, parent_id, is_active, is_system, flags FROM accounts WHERE id=$1 FOR UPDATE`,
        [id],
      )
    ).rows[0];
    if (!r) throw fail('ACCOUNT_NOT_FOUND', 404, 'Account not found');
    return r as Row;
  }

  private async checkParent(
    tx: Tx,
    type: string,
    parentId: string | null | undefined,
    selfId?: string,
  ) {
    if (!parentId) return;
    const p = await this.load(tx, parentId);
    if (!p.flags?.header)
      throw fail(
        'PARENT_NOT_A_GROUP',
        422,
        `${p.code} ${p.name} is not a group. Choose a group account as the parent`,
      );
    if (p.type !== type)
      throw fail(
        'PARENT_TYPE_MISMATCH',
        422,
        `An account must sit under a parent of the same kind (${type})`,
      );
    if (!p.is_active) throw fail('PARENT_INACTIVE', 422, 'The parent account is inactive');
    // an account cannot be moved under itself or one of its own sub-accounts
    for (let cur: string | null = p.id; cur && selfId; ) {
      if (cur === selfId) throw fail('PARENT_CYCLE', 422, 'An account cannot sit under itself');
      cur =
        ((await tx.query(`SELECT parent_id FROM accounts WHERE id=$1`, [cur])).rows[0]
          ?.parent_id as string | null) ?? null;
    }
  }

  async create(a: { tenantId: string; userId: string }, i: z.infer<typeof accountSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => this.createIn(tx, a, i));
  }

  private async createIn(
    tx: Tx,
    a: { tenantId: string; userId: string },
    i: z.infer<typeof accountSchema>,
  ) {
    if ((await tx.query(`SELECT 1 FROM accounts WHERE code=$1`, [i.code])).rowCount)
      throw fail('CODE_TAKEN', 409, `Account code ${i.code} is already used`);
    await this.checkParent(tx, i.type, i.parentId);
    const id = randomUUID();
    await tx.query(
      `INSERT INTO accounts (id, tenant_id, code, name, type, subtype, parent_id, flags) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        id,
        a.tenantId,
        i.code,
        i.name,
        i.type,
        i.isGroup ? 'header' : 'general',
        i.parentId ?? null,
        JSON.stringify(i.isGroup ? { header: true } : {}),
      ],
    );
    await this.audit.record(tx, {
      module: 'accounting',
      action: 'account_created',
      category: 'financial',
      entityType: 'account',
      entityId: id,
      summary: `Account ${i.code} ${i.name} created`,
    });
    return { id };
  }

  async update(a: { tenantId: string }, id: string, i: z.infer<typeof updateAccountSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const cur = await this.load(tx, id);
      const used = (await tx.query(`SELECT 1 FROM journal_lines WHERE account_id=$1 LIMIT 1`, [id]))
        .rowCount;
      const mapped = (
        await tx.query(`SELECT 1 FROM account_mappings WHERE account_id=$1 LIMIT 1`, [id])
      ).rowCount;
      if (i.code !== undefined && i.code !== cur.code) {
        if (cur.is_system || mapped || used)
          throw fail(
            'CODE_LOCKED',
            409,
            'The code of an account that has been posted to, or that the system relies on, cannot change. Rename it instead',
          );
        if (
          (await tx.query(`SELECT 1 FROM accounts WHERE code=$1 AND id<>$2`, [i.code, id])).rowCount
        )
          throw fail('CODE_TAKEN', 409, `Account code ${i.code} is already used`);
      }
      if (i.parentId !== undefined && i.parentId !== cur.parent_id) {
        if (cur.is_system && !cur.flags?.header)
          throw fail(
            'SYSTEM_ACCOUNT',
            409,
            'The system relies on where this account sits, so it cannot be moved',
          );
        await this.checkParent(tx, cur.type, i.parentId, id);
      }
      await tx.query(
        `UPDATE accounts SET code=$2, name=$3, parent_id=$4, updated_at=now() WHERE id=$1`,
        [
          id,
          i.code ?? cur.code,
          i.name ?? cur.name,
          i.parentId === undefined ? cur.parent_id : i.parentId,
        ],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'account_edited',
        category: 'financial',
        entityType: 'account',
        entityId: id,
        summary: `Account ${cur.code} ${cur.name} edited`,
        changes: {
          ...(i.name && i.name !== cur.name ? { name: { from: cur.name, to: i.name } } : {}),
          ...(i.code && i.code !== cur.code ? { code: { from: cur.code, to: i.code } } : {}),
        },
      });
    });
  }

  /** An account is deactivated, never deleted: its history stays. Refused while it would leave the books or the system short. */
  async setActive(a: { tenantId: string }, id: string, active: boolean) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const cur = await this.load(tx, id);
      if (cur.is_active === active) return;
      if (!active) {
        if (
          cur.is_system ||
          (await tx.query(`SELECT 1 FROM account_mappings WHERE account_id=$1`, [id])).rowCount
        )
          throw fail(
            'SYSTEM_ACCOUNT',
            409,
            'The system posts to this account, so it cannot be deactivated',
          );
        if (
          (
            await tx.query(`SELECT 1 FROM bank_accounts WHERE ledger_account_id=$1 AND is_active`, [
              id,
            ])
          ).rowCount
        )
          throw fail(
            'BANK_ACCOUNT_LINKED',
            409,
            'A bank account uses this account. Close the bank account first',
          );
        if (
          (await tx.query(`SELECT 1 FROM accounts WHERE parent_id=$1 AND is_active`, [id])).rowCount
        )
          throw fail('HAS_ACTIVE_CHILDREN', 409, 'Deactivate the accounts under it first');
        const bal = (
          await tx.query(
            `SELECT COALESCE(SUM(debit),0) - COALESCE(SUM(credit),0) AS b FROM journal_lines WHERE account_id=$1`,
            [id],
          )
        ).rows[0].b;
        if (BigInt(bal) !== 0n)
          throw fail(
            'HAS_BALANCE',
            409,
            'This account still has a balance. Move it with a journal first',
          );
      } else if (cur.parent_id) {
        const p = await this.load(tx, cur.parent_id);
        if (!p.is_active) throw fail('PARENT_INACTIVE', 409, 'Reactivate the parent account first');
      }
      await tx.query(`UPDATE accounts SET is_active=$2, updated_at=now() WHERE id=$1`, [
        id,
        active,
      ]);
      await this.audit.record(tx, {
        module: 'accounting',
        action: active ? 'account_reactivated' : 'account_deactivated',
        category: 'financial',
        entityType: 'account',
        entityId: id,
        summary: `Account ${cur.code} ${cur.name} ${active ? 'reactivated' : 'deactivated'}`,
      });
    });
  }

  // ---------------------------------------------------------------- CSV

  /** The chart as a file that can be imported again (in another company, say). Balances are in the screen and the reports. */
  async exportCsv(tenantId: string): Promise<string> {
    return this.db.forTenant(tenantId, async (tx) => {
      const rows = await this.all(tx);
      const code = new Map(rows.map((r) => [r.id, r.code]));
      return (
        csvRow(['Code', 'Name', 'Type', 'Parent code', 'Group', 'Active']) +
        rows
          .map((r) =>
            csvRow([
              r.code,
              r.name,
              r.type,
              r.parent_id ? code.get(r.parent_id) : '',
              r.flags?.header ? 'yes' : 'no',
              r.is_active ? 'yes' : 'no',
            ]),
          )
          .join('')
      );
    });
  }

  /**
   * Adds accounts from a file. Existing codes are skipped, never overwritten. A parent may be earlier in the same file or
   * already in the chart. With `commit` false nothing is saved: the person sees what would happen first.
   */
  async importCsv(a: { tenantId: string; userId: string }, i: { csv: string; commit: boolean }) {
    let table: string[][];
    try {
      table = parseCsv(i.csv);
    } catch (e) {
      if (e instanceof RangeError) throw fail('BAD_CSV', 422, e.message);
      throw e;
    }
    const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');
    const head = (table[0] ?? []).map(norm);
    const col = (names: string[]) => head.findIndex((h) => names.includes(h));
    const c = {
      code: col(['code', 'accountcode', 'number', 'accountnumber']),
      name: col(['name', 'accountname', 'title']),
      type: col(['type', 'accounttype', 'category', 'class']),
      parent: col(['parentcode', 'parentid', 'parent', 'parentaccount', 'under']),
      group: col(['group', 'isgroup', 'heading', 'header']),
    };
    if (table.length < 2 || c.code < 0 || c.name < 0 || c.type < 0)
      throw fail(
        'BAD_CSV',
        422,
        'The file needs a header row with Code, Name and Type columns, and at least one account',
      );
    if (table.length - 1 > IMPORT_MAX_ACCOUNTS)
      throw fail(
        'TOO_MANY_ROWS',
        422,
        `A file can hold up to ${IMPORT_MAX_ACCOUNTS} accounts. Split it`,
      );
    const cell = (r: string[], k: number) => (k < 0 ? '' : (r[k] ?? '').trim());
    const rows = table.slice(1).map((r, n) => ({
      line: n + 2,
      code: cell(r, c.code),
      name: cell(r, c.name),
      /** Spaces before the name: how some systems show that an account sits under the one above it. */
      indent: (r[c.name] ?? '').length - (r[c.name] ?? '').trimStart().length,
      type: cell(r, c.type).toLowerCase() as Type,
      parent: cell(r, c.parent),
      group: /^(y|yes|true|1|group|heading)$/i.test(cell(r, c.group)),
    }));
    return this.db.forTenant(a.tenantId, async (tx) => {
      const existing = new Map((await this.all(tx)).map((r) => [r.code, r]));
      const result: ImportAccountRow[] = [];
      const seen = new Set<string>();
      const pending = rows.map((r) => ({
        r,
        out: { line: r.line, code: r.code, name: r.name, status: 'ok' } as ImportAccountRow,
      }));
      for (const { r, out } of pending) {
        result.push(out);
        const bad = (reason: string) => Object.assign(out, { status: 'invalid' as const, reason });
        if (!/^[0-9A-Za-z.-]{2,12}$/.test(r.code))
          bad('The code must be 2 to 12 letters, digits, dots or dashes');
        else if (r.name.length < 2 || r.name.length > 120)
          bad('The name must be 2 to 120 characters');
        else if (!(ACCOUNT_TYPES as readonly string[]).includes(r.type))
          bad('The type must be asset, liability, equity, income or expense');
        else if (existing.has(r.code) || seen.has(r.code))
          Object.assign(out, {
            status: 'duplicate' as const,
            reason: 'This code is already in use',
          });
        else seen.add(r.code);
      }
      // parents: from the chart, or from a row of this file that is itself fine
      const fileRows = new Map(
        pending.filter((p) => p.out.status === 'ok').map((p) => [p.r.code, p.r]),
      );
      // A parent that names nothing here (an id from another system) falls back on indentation: the nearest row above with less.
      for (const [n, { r, out }] of pending.entries()) {
        if (out.status !== 'ok' || !r.indent) continue;
        if (r.parent && (existing.has(r.parent) || fileRows.has(r.parent))) continue;
        for (let k = n - 1; k >= 0; k--) {
          const above = pending[k]!;
          if (above.r.indent < r.indent) {
            if (above.out.status !== 'invalid') r.parent = above.r.code;
            break;
          }
        }
      }
      for (const { r, out } of pending) {
        if (out.status !== 'ok' || !r.parent) continue;
        const inChart = existing.get(r.parent);
        const inFile = fileRows.get(r.parent);
        const p = inChart
          ? {
              header: Boolean(inChart.flags?.header),
              type: inChart.type,
              active: inChart.is_active,
            }
          : inFile
            ? { header: inFile.group, type: inFile.type, active: true }
            : null;
        if (!p)
          Object.assign(out, {
            status: 'invalid' as const,
            reason: `Parent ${r.parent} is not in the chart or the file`,
          });
        else if (!p.header)
          Object.assign(out, {
            status: 'invalid' as const,
            reason: `Parent ${r.parent} is not a group`,
          });
        else if (p.type !== r.type)
          Object.assign(out, {
            status: 'invalid' as const,
            reason: 'The parent is a different kind of account',
          });
        else if (!p.active)
          Object.assign(out, {
            status: 'invalid' as const,
            reason: `Parent ${r.parent} is inactive`,
          });
      }
      const ok = pending.filter((p) => p.out.status === 'ok');
      if (i.commit) {
        // parents first, so each child finds its parent already saved
        const ids = new Map<string, string>([...existing.values()].map((r) => [r.code, r.id]));
        let left = [...ok];
        while (left.length) {
          const ready = left.filter((p) => !p.r.parent || ids.has(p.r.parent));
          if (!ready.length)
            throw fail(
              'PARENT_CYCLE',
              422,
              'The parents in this file refer to each other in a circle',
            );
          for (const { r } of ready) {
            const parentId = r.parent ? ids.get(r.parent) : null;
            const { id } = await this.createIn(tx, a, {
              code: r.code,
              name: r.name,
              type: r.type,
              parentId,
              isGroup: r.group,
            });
            ids.set(r.code, id);
          }
          left = left.filter((p) => !ready.includes(p));
        }
        if (ok.length)
          await this.audit.record(tx, {
            module: 'accounting',
            action: 'accounts_imported',
            category: 'financial',
            entityType: 'account',
            summary: `${ok.length} account${ok.length === 1 ? '' : 's'} imported from a file`,
          });
      }
      return {
        rows: result,
        summary: {
          ok: ok.length,
          invalid: result.filter((x) => x.status === 'invalid').length,
          duplicate: result.filter((x) => x.status === 'duplicate').length,
        },
        committed: i.commit,
      };
    });
  }
}
