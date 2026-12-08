import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { DbService } from '../db/db.service.js';
import { money, readTable } from '../accounting/imports.logic.js';
import {
  bad as badCsv,
  empty as emptyResult,
  finish as finishResult,
  type ImportResult,
} from '../accounting/imports.logic.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

@Injectable()
export class BudgetingService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async summary(tenantId: string, periodId?: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const [{ rows: periods }, { rows: departments }, { rows: accounts }] = await Promise.all([
        tx.query(
          `SELECT id, name, start_date::text, end_date::text, status, created_at::text
             FROM budget_periods
            ORDER BY start_date DESC`,
        ),
        tx.query(`SELECT id, name FROM departments WHERE is_active = true ORDER BY name ASC`),
        tx.query(
          `SELECT id, code, name, type FROM accounts WHERE is_active = true ORDER BY code ASC`,
        ),
      ]);

      const activePeriodId = periodId ?? (periods[0]?.id as string | undefined) ?? null;
      const { rows: budgets } = activePeriodId
        ? await tx.query(
            `SELECT b.id, b.period_id, bp.name AS period_name, bp.start_date::text, bp.end_date::text,
                    b.department_id, d.name AS department_name,
                    b.account_id, a.code AS account_code, a.name AS account_name,
                    b.category_label, b.budget_amount_kobo::text, b.revision_no, b.status, b.notes,
                    b.approved_at::text, b.created_at::text,
                    COALESCE((
                      SELECT SUM(jl.debit)
                        FROM journal_lines jl
                        JOIN journal_entries je ON je.id = jl.entry_id
                       WHERE jl.account_id = b.account_id
                         AND je.entry_date BETWEEN bp.start_date AND bp.end_date
                    ), 0)::text AS actual_amount_kobo
               FROM department_budgets b
               JOIN budget_periods bp ON bp.id = b.period_id
               JOIN departments d ON d.id = b.department_id
               JOIN accounts a ON a.id = b.account_id
              WHERE b.period_id = $1
              ORDER BY d.name ASC, b.category_label ASC`,
            [activePeriodId],
          )
        : { rows: [] };

      let totalBudget = 0n;
      let totalActual = 0n;
      const enriched = budgets.map((row) => {
        const budget = BigInt(row.budget_amount_kobo as string);
        const actual = BigInt(row.actual_amount_kobo as string);
        const variance = budget - actual;
        const utilizationPct =
          budget > 0n ? Math.round((Number(actual) / Number(budget)) * 1000) / 10 : 0;
        totalBudget += budget;
        totalActual += actual;
        return {
          ...row,
          variance_kobo: variance.toString(),
          utilization_pct: utilizationPct,
        };
      });

      const { rows: revisions } = await tx.query(
        `SELECT r.id, r.budget_id, b.category_label, r.revision_no,
                r.previous_amount_kobo::text, r.new_amount_kobo::text, r.reason, r.created_at::text
           FROM budget_revisions r
           JOIN department_budgets b ON b.id = r.budget_id
          WHERE ($1::uuid IS NULL OR b.period_id = $1)
          ORDER BY r.created_at DESC
          LIMIT 50`,
        [activePeriodId],
      );

      return {
        activePeriodId,
        periods,
        departments,
        accounts,
        budgets: enriched,
        revisions,
        totals: {
          budgetAmountKobo: totalBudget.toString(),
          actualAmountKobo: totalActual.toString(),
          varianceKobo: (totalBudget - totalActual).toString(),
          utilizationPct:
            totalBudget > 0n
              ? Math.round((Number(totalActual) / Number(totalBudget)) * 1000) / 10
              : 0,
        },
      };
    });
  }

  async createPeriod(
    tenantId: string,
    input: {
      name: string;
      startDate: string;
      endDate: string;
      status?: 'draft' | 'open' | 'closed';
    },
  ) {
    if (input.endDate < input.startDate) {
      throw fail('INVALID_PERIOD', 400, 'End date must be on or after start date');
    }
    try {
      return await this.db.forTenant(tenantId, async (tx) => {
        const id = randomUUID();
        const { rows } = await tx.query(
          `INSERT INTO budget_periods (id, tenant_id, name, start_date, end_date, status)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, name, start_date::text, end_date::text, status, created_at::text`,
          [id, tenantId, input.name, input.startDate, input.endDate, input.status ?? 'open'],
        );
        await this.audit.record(tx, {
          module: 'budgeting',
          action: 'budget_period.created',
          category: 'financial',
          entityType: 'budget_period',
          entityId: id,
          summary: `Created budget period ${input.name}`,
        });
        return rows[0];
      });
    } catch (err: unknown) {
      if ((err as { code?: string } | null)?.code === '23505') {
        throw fail('DUPLICATE_PERIOD_NAME', 409, 'Budget period name already exists');
      }
      throw err;
    }
  }

  async updatePeriod(tenantId: string, id: string, input: { status: 'draft' | 'open' | 'closed' }) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `UPDATE budget_periods SET status = $2 WHERE id = $1
         RETURNING id, name, start_date::text, end_date::text, status`,
        [id, input.status],
      );
      if (!rows.length) throw fail('BUDGET_PERIOD_NOT_FOUND', 404, 'Budget period not found');
      await this.audit.record(tx, {
        module: 'budgeting',
        action: 'budget_period.updated',
        category: 'financial',
        entityType: 'budget_period',
        entityId: id,
        summary: `Updated budget period ${rows[0].name} status to ${input.status}`,
      });
      return rows[0];
    });
  }

  async createBudget(
    tenantId: string,
    userId: string,
    input: {
      periodId: string;
      departmentId: string;
      accountId: string;
      categoryLabel: string;
      budgetAmountKobo: string;
      notes?: string;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const [{ rows: p }, { rows: d }, { rows: a }] = await Promise.all([
        tx.query(`SELECT id FROM budget_periods WHERE id = $1`, [input.periodId]),
        tx.query(`SELECT id, name FROM departments WHERE id = $1`, [input.departmentId]),
        tx.query(`SELECT id, code, name FROM accounts WHERE id = $1`, [input.accountId]),
      ]);
      if (!p.length) throw fail('BUDGET_PERIOD_NOT_FOUND', 404, 'Budget period not found');
      if (!d.length) throw fail('DEPARTMENT_NOT_FOUND', 404, 'Department not found');
      if (!a.length) throw fail('ACCOUNT_NOT_FOUND', 404, 'Account not found');

      const id = randomUUID();
      const { rows } = await tx.query(
        `INSERT INTO department_budgets
           (id, tenant_id, period_id, department_id, account_id, category_label, budget_amount_kobo, notes, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7::bigint, $8, $9)
         RETURNING id, period_id, department_id, account_id, category_label,
                   budget_amount_kobo::text, revision_no, status, notes, created_at::text`,
        [
          id,
          tenantId,
          input.periodId,
          input.departmentId,
          input.accountId,
          input.categoryLabel,
          input.budgetAmountKobo,
          input.notes ?? null,
          userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'budgeting',
        action: 'budget.created',
        category: 'financial',
        entityType: 'department_budget',
        entityId: id,
        summary: `Created budget for ${d[0].name} / ${input.categoryLabel}`,
      });
      return rows[0];
    });
  }

  /**
   * Budget lines from a file into one period: department, account code, category and amount. A line the period
   * already has (same department, account and category) is skipped.
   */
  async importBudgets(
    tenantId: string,
    userId: string,
    periodId: string,
    csv: string,
    commit: boolean,
  ): Promise<ImportResult> {
    let t;
    try {
      t = readTable(
        csv,
        {
          department: ['Department', 'Dept'],
          account: ['Account Code', 'Account', 'GL code'],
          category: ['Category', 'Budget line', 'Description'],
          amount: ['Amount', 'Budget', 'Budget amount'],
          notes: ['Notes', 'Memo'],
        },
        ['department', 'account', 'category', 'amount'],
      );
    } catch (e) {
      throw badCsv(e);
    }
    const look = await this.db.forTenant(tenantId, async (tx) => {
      const p = await tx.query(`SELECT id FROM budget_periods WHERE id=$1`, [periodId]);
      if (!p.rowCount) throw fail('BUDGET_PERIOD_NOT_FOUND', 404, 'Budget period not found');
      return {
        departments: (await tx.query(`SELECT id, lower(btrim(name)) AS n FROM departments`)).rows,
        accounts: (
          await tx.query(`SELECT id, lower(btrim(code)) AS c FROM accounts WHERE is_active`)
        ).rows,
        existing: new Set(
          (
            await tx.query(
              `SELECT department_id || ':' || account_id || ':' || lower(category_label) AS k
                 FROM department_budgets WHERE period_id=$1`,
              [periodId],
            )
          ).rows.map((r) => r.k as string),
        ),
      };
    });
    const out = emptyResult();
    out.ignoredColumns = t.ignored;
    const ready: Array<{ ref: string; input: Parameters<BudgetingService['createBudget']>[2] }> =
      [];
    for (const r of t.rows) {
      const problems: string[] = [];
      const dep = look.departments.find((d) => d.n === r.get('department').trim().toLowerCase());
      if (!dep) problems.push(`No department is called "${r.get('department')}"`);
      const acc = look.accounts.find((x) => x.c === r.get('account').trim().toLowerCase());
      if (!acc) problems.push(`No active account has code "${r.get('account')}"`);
      const category = r.get('category').trim();
      if (category.length < 2) problems.push('Category is required');
      const amt = money(r.get('amount'), 'Amount');
      if (amt.error) problems.push(amt.error);
      else if (amt.kobo === null || amt.kobo <= 0n) problems.push('Amount must be above zero');
      const key = dep && acc ? `${dep.id}:${acc.id}:${category.toLowerCase()}` : '';
      const dup = Boolean(key) && look.existing.has(key);
      if (key) look.existing.add(key);
      const status = problems.length ? 'invalid' : dup ? 'duplicate' : 'ok';
      out.rows.push({
        line: r.line,
        label: `${r.get('department')} · ${r.get('account')} · ${category}`,
        status,
        reason: problems.length
          ? problems.join('; ')
          : dup
            ? 'This period already has this line'
            : null,
      });
      if (status === 'ok')
        ready.push({
          ref: `line ${r.line}`,
          input: {
            periodId,
            departmentId: dep!.id as string,
            accountId: acc!.id as string,
            categoryLabel: category.slice(0, 120),
            budgetAmountKobo: amt.kobo!.toString(),
            ...(r.get('notes') ? { notes: r.get('notes').slice(0, 500) } : {}),
          },
        });
    }
    if (commit) {
      for (const d of ready) {
        try {
          const made = (await this.createBudget(tenantId, userId, d.input)) as { id: string };
          out.results.push({ ref: d.ref, id: made.id, number: null });
        } catch (e) {
          out.results.push({ ref: d.ref, error: (e as Error).message });
        }
      }
      out.committed = true;
    }
    return finishResult(out);
  }

  async reviseBudget(
    tenantId: string,
    userId: string,
    id: string,
    input: { newAmountKobo: string; reason: string },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, budget_amount_kobo::text, revision_no, category_label FROM department_budgets WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (!rows.length) throw fail('BUDGET_NOT_FOUND', 404, 'Department budget not found');
      const prev = rows[0];
      const nextRev = Number(prev.revision_no) + 1;

      await tx.query(
        `INSERT INTO budget_revisions
           (id, tenant_id, budget_id, revision_no, previous_amount_kobo, new_amount_kobo, reason, changed_by)
         VALUES ($1, $2, $3, $4, $5::bigint, $6::bigint, $7, $8)`,
        [
          randomUUID(),
          tenantId,
          id,
          nextRev,
          prev.budget_amount_kobo,
          input.newAmountKobo,
          input.reason,
          userId,
        ],
      );
      const { rows: updated } = await tx.query(
        `UPDATE department_budgets
            SET budget_amount_kobo = $2::bigint,
                revision_no = $3,
                updated_at = now()
          WHERE id = $1
          RETURNING id, category_label, budget_amount_kobo::text, revision_no, status`,
        [id, input.newAmountKobo, nextRev],
      );
      await this.audit.record(tx, {
        module: 'budgeting',
        action: 'budget.revised',
        category: 'financial',
        entityType: 'department_budget',
        entityId: id,
        summary: `Revised budget "${prev.category_label}" (rev ${nextRev}): ${input.reason}`,
        changes: { from: prev.budget_amount_kobo, to: input.newAmountKobo },
      });
      return updated[0];
    });
  }

  async approveBudget(tenantId: string, userId: string, id: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `UPDATE department_budgets
            SET status = 'approved',
                approved_by = $2,
                approved_at = now(),
                updated_at = now()
          WHERE id = $1
          RETURNING id, category_label, status, approved_at::text`,
        [id, userId],
      );
      if (!rows.length) throw fail('BUDGET_NOT_FOUND', 404, 'Department budget not found');
      await this.audit.record(tx, {
        module: 'budgeting',
        action: 'budget.approved',
        category: 'financial',
        entityType: 'department_budget',
        entityId: id,
        summary: `Approved budget "${rows[0].category_label}"`,
      });
      return rows[0];
    });
  }
}
