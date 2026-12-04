import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { DbService } from '../db/db.service.js';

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
