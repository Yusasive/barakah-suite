import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type {
  budgetCeilingSchema,
  linkProjectDocumentSchema,
  projectBudgetLineSchema,
  projectSchema,
  projectTaskSchema,
  projectTimesheetSchema,
  updateProjectSchema,
  updateProjectTaskSchema,
} from '@barakah/contracts';
import { fail, lagosDate } from '../accounting/shared.js';
import { Clock } from '../common/clock.js';
import { AuditService } from '../audit/audit.service.js';
import { DbService, type Tx } from '../db/db.service.js';
import type { TableDoc } from '../reports/table-doc.js';
import { budgetComparison, marginBps, progressPercent, timesheetCost } from './projects.logic.js';

export interface ProjectsActor {
  tenantId: string;
  userId: string;
  branchScope?: 'all' | string[];
}

const isUnique = (e: unknown, constraint: string) =>
  (e as { code?: string; constraint?: string })?.code === '23505' &&
  (e as { constraint?: string }).constraint === constraint;

const isoDate = (v: unknown): string => {
  if (v instanceof Date) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  return String(v).slice(0, 10);
};

function assertBranchAllowed(
  branchScope: 'all' | string[] | undefined,
  branchId: string | null | undefined,
) {
  if (!branchScope || branchScope === 'all' || !branchId) return;
  if (!branchScope.includes(branchId)) {
    throw fail('FORBIDDEN', 403, 'You do not have access to projects in this branch');
  }
}

const DOC_TABLES: Record<
  z.infer<typeof linkProjectDocumentSchema>['docType'],
  { table: string; label: string }
> = {
  invoice: { table: 'sales_invoices', label: 'invoice' },
  bill: { table: 'bills', label: 'bill' },
  expense: { table: 'expense_claims', label: 'expense' },
  requisition: { table: 'requisitions', label: 'requisition' },
  payroll_run: { table: 'payroll_runs', label: 'payroll run' },
};

@Injectable()
export class ProjectsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  private async companyName(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(`SELECT name FROM tenants WHERE id=$1`, [tenantId]);
      return (r.rows[0]?.name as string) ?? 'Company';
    });
  }

  // ---------------------------------------------------------------- budget ceiling (PRJ-007)

  async getBudgetCeiling(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(`SELECT project_budget_ceiling FROM tenants WHERE id=$1`, [
        tenantId,
      ]);
      return { ceiling: String(r.rows[0]?.project_budget_ceiling ?? '100000000000') };
    });
  }

  async setBudgetCeiling(a: ProjectsActor, i: z.infer<typeof budgetCeilingSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      await tx.query(`UPDATE tenants SET project_budget_ceiling=$2 WHERE id=$1`, [
        a.tenantId,
        i.ceiling.toString(),
      ]);
      await this.audit.record(tx, {
        module: 'projects',
        action: 'budget_ceiling_updated',
        entityType: 'tenant',
        entityId: a.tenantId,
        summary: `Project budget ceiling set to ${i.ceiling.toString()} kobo`,
      });
      return { ceiling: i.ceiling.toString() };
    });
  }

  private async assertWithinCeiling(tx: Tx, tenantId: string, budget: bigint) {
    const r = await tx.query(`SELECT project_budget_ceiling FROM tenants WHERE id=$1`, [tenantId]);
    const ceiling = BigInt(r.rows[0]?.project_budget_ceiling ?? '100000000000');
    if (budget > ceiling) {
      const fmtCeiling = `NGN ${(Number(ceiling) / 100).toLocaleString('en-NG')}`;
      throw fail(
        'BUDGET_EXCEEDS_CEILING',
        422,
        `Project budget exceeds the configured ceiling of ${fmtCeiling}. Check the amount or raise the ceiling in Projects settings.`,
      );
    }
  }

  // ---------------------------------------------------------------- financials rollup (PRJ-002, PRJ-006)

  private async rollupFinancials(tx: Tx, projectIds: string[]) {
    if (projectIds.length === 0) return new Map<string, { revenue: bigint; cost: bigint }>();
    const [inv, bill, exp, req, pay, ts] = await Promise.all([
      tx.query(
        `SELECT project_id, COALESCE(SUM(net_total), 0) AS s FROM sales_invoices
          WHERE project_id = ANY($1::uuid[]) AND status = 'issued' GROUP BY project_id`,
        [projectIds],
      ),
      tx.query(
        `SELECT project_id, COALESCE(SUM(net_total), 0) AS s FROM bills
          WHERE project_id = ANY($1::uuid[]) AND status = 'posted' GROUP BY project_id`,
        [projectIds],
      ),
      tx.query(
        `SELECT project_id, COALESCE(SUM(amount), 0) AS s FROM expense_claims
          WHERE project_id = ANY($1::uuid[]) AND status = 'posted' GROUP BY project_id`,
        [projectIds],
      ),
      tx.query(
        `SELECT r.project_id, COALESCE(SUM(r.amount), 0) AS s
           FROM requisitions r
           JOIN workflow_instances w ON w.id = r.workflow_id
          WHERE r.project_id = ANY($1::uuid[]) AND w.state IN ('approved', 'paid')
          GROUP BY r.project_id`,
        [projectIds],
      ),
      tx.query(
        `SELECT project_id, COALESCE(SUM(total_gross + total_pension_employer), 0) AS s FROM payroll_runs
          WHERE project_id = ANY($1::uuid[]) AND status IN ('approved', 'posted', 'paid') GROUP BY project_id`,
        [projectIds],
      ),
      tx.query(
        `SELECT project_id, COALESCE(SUM(cost), 0) AS s FROM project_timesheets
          WHERE project_id = ANY($1::uuid[]) GROUP BY project_id`,
        [projectIds],
      ),
    ]);

    const map = new Map<string, { revenue: bigint; cost: bigint }>();
    const touch = (id: string) => {
      let cur = map.get(id);
      if (!cur) {
        cur = { revenue: 0n, cost: 0n };
        map.set(id, cur);
      }
      return cur;
    };
    for (const r of inv.rows) touch(r.project_id as string).revenue += BigInt(r.s);
    for (const q of [bill, exp, req, pay, ts]) {
      for (const r of q.rows) touch(r.project_id as string).cost += BigInt(r.s);
    }
    return map;
  }

  // ---------------------------------------------------------------- projects CRUD (PRJ-001)

  async listProjects(
    tenantId: string,
    q: { status?: string; search?: string; limit?: number; offset?: number },
    branchScope: 'all' | string[] = 'all',
  ) {
    const allowedBranches = branchScope === 'all' ? null : branchScope;
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
    const offset = Math.max(q.offset ?? 0, 0);
    return this.db.forTenant(tenantId, async (tx) => {
      const s = q.search?.trim() || null;
      const r = await tx.query(
        `SELECT p.*, c.name AS client_name, u.name AS manager_name, b.name AS branch_name,
                (SELECT COUNT(*)::int FROM project_tasks t WHERE t.project_id = p.id) AS total_tasks,
                (SELECT COUNT(*)::int FROM project_tasks t WHERE t.project_id = p.id AND t.status = 'done') AS done_tasks
           FROM projects p
           LEFT JOIN contacts c ON c.id = p.client_id
           LEFT JOIN users u ON u.id = p.manager_id
           LEFT JOIN branches b ON b.id = p.branch_id
          WHERE ($1::text IS NULL OR p.status = $1)
            AND ($2::text IS NULL OR p.code ILIKE '%' || $2 || '%' OR p.name ILIKE '%' || $2 || '%')
            AND ($3::uuid[] IS NULL OR p.branch_id IS NULL OR p.branch_id = ANY($3))
          ORDER BY p.created_at DESC
          LIMIT $4 OFFSET $5`,
        [q.status ?? null, s, allowedBranches, limit + 1, offset],
      );

      const more = r.rows.length > limit;
      const pageRows = more ? r.rows.slice(0, limit) : r.rows;
      const ids = pageRows.map((x) => x.id as string);
      const fin = await this.rollupFinancials(tx, ids);

      return {
        more,
        projects: pageRows.map((x) => {
          const budget = BigInt(x.budget);
          const f = fin.get(x.id as string) ?? { revenue: 0n, cost: 0n };
          const cmp = budgetComparison(budget, f.cost);
          return {
            id: x.id as string,
            code: x.code as string,
            name: x.name as string,
            clientId: (x.client_id as string | null) ?? null,
            clientName: (x.client_name as string | null) ?? null,
            managerId: (x.manager_id as string | null) ?? null,
            managerName: (x.manager_name as string | null) ?? null,
            branchName: (x.branch_name as string | null) ?? null,
            startDate: isoDate(x.start_date),
            endDate: x.end_date ? isoDate(x.end_date) : null,
            budget: budget.toString(),
            status: x.status as string,
            revenue: f.revenue.toString(),
            cost: f.cost.toString(),
            profit: (f.revenue - f.cost).toString(),
            marginBps: marginBps(f.revenue, f.cost),
            overBudget: cmp.overBudget,
            utilisationBps: cmp.utilisationBps,
            progressPct: progressPercent(Number(x.done_tasks), Number(x.total_tasks)),
            totalTasks: Number(x.total_tasks),
            doneTasks: Number(x.done_tasks),
          };
        }),
      };
    });
  }

  private async getProjectIn(tx: Tx, id: string) {
    const r = await tx.query(
      `SELECT p.*, c.name AS client_name, u.name AS manager_name, b.name AS branch_name
         FROM projects p
         LEFT JOIN contacts c ON c.id = p.client_id
         LEFT JOIN users u ON u.id = p.manager_id
         LEFT JOIN branches b ON b.id = p.branch_id
        WHERE p.id=$1`,
      [id],
    );
    const x = r.rows[0];
    if (!x) throw fail('PROJECT_NOT_FOUND', 404, 'Project not found');

    const [
      finMap,
      bLines,
      tasks,
      timesheets,
      linkedInv,
      linkedBills,
      linkedExp,
      linkedReq,
      linkedPay,
      tsByCat,
      billByAcc,
      expByAcc,
      jlByAcc,
    ] = await Promise.all([
      this.rollupFinancials(tx, [id]),
      tx.query(
        `SELECT bl.*, a.code AS account_code, a.name AS account_name
           FROM project_budget_lines bl LEFT JOIN accounts a ON a.id = bl.account_id
          WHERE bl.project_id=$1 ORDER BY lower(bl.category)`,
        [id],
      ),
      tx.query(
        `SELECT t.*, u.name AS owner_name
           FROM project_tasks t LEFT JOIN users u ON u.id = t.owner_id
          WHERE t.project_id=$1 ORDER BY t.is_milestone DESC, t.due_date NULLS LAST, t.created_at`,
        [id],
      ),
      tx.query(
        `SELECT ts.*, e.full_name AS employee_name, e.staff_no
           FROM project_timesheets ts LEFT JOIN employees e ON e.id = ts.employee_id
          WHERE ts.project_id=$1 ORDER BY ts.work_date DESC, ts.created_at DESC`,
        [id],
      ),
      tx.query(
        `SELECT i.id, i.number, i.issue_date::text AS date, i.due_date::text AS due, i.net_total AS amount, i.total,
                i.status, c.id AS contact_id, c.name AS contact_name,
                COALESCE((SELECT SUM(a.amount) FROM allocations a WHERE a.invoice_id = i.id), 0) AS paid
           FROM sales_invoices i JOIN contacts c ON c.id = i.contact_id
          WHERE i.project_id=$1 ORDER BY i.issue_date DESC`,
        [id],
      ),
      tx.query(
        `SELECT id, number, bill_date::text AS date, net_total AS amount, status
           FROM bills WHERE project_id=$1 ORDER BY bill_date DESC`,
        [id],
      ),
      tx.query(
        `SELECT id, number, description AS title, expense_date::text AS date, amount, status
           FROM expense_claims WHERE project_id=$1 ORDER BY expense_date DESC`,
        [id],
      ),
      tx.query(
        `SELECT r.id, r.number, r.title, r.created_at::date::text AS date, r.amount, w.state AS status
           FROM requisitions r
           JOIN workflow_instances w ON w.id = r.workflow_id
          WHERE r.project_id=$1 ORDER BY r.created_at DESC`,
        [id],
      ),
      tx.query(
        `SELECT id, period_year, period_month, (total_gross + total_pension_employer) AS amount, status
           FROM payroll_runs WHERE project_id=$1 ORDER BY period_year DESC, period_month DESC`,
        [id],
      ),
      tx.query(
        `SELECT lower(btrim(category)) AS cat, COALESCE(SUM(cost), 0) AS s
           FROM project_timesheets WHERE project_id=$1 GROUP BY 1`,
        [id],
      ),
      tx.query(
        `SELECT bl.account_id, COALESCE(SUM(bl.net), 0) AS s
           FROM bill_lines bl
           JOIN bills b ON b.id = bl.bill_id
          WHERE b.project_id=$1 AND b.status = 'posted'
          GROUP BY bl.account_id`,
        [id],
      ),
      tx.query(
        `SELECT category_id AS account_id, COALESCE(SUM(amount), 0) AS s
           FROM expense_claims
          WHERE project_id=$1 AND status = 'posted'
          GROUP BY category_id`,
        [id],
      ),
      tx.query(
        `SELECT jl.account_id, COALESCE(SUM(jl.debit - jl.credit), 0) AS s
           FROM journal_lines jl
           JOIN journal_entries je ON je.id = jl.entry_id
           JOIN accounts a ON a.id = jl.account_id AND a.type = 'expense'
          WHERE jl.project_id=$1 AND je.source_type NOT IN ('bill', 'expense')
          GROUP BY jl.account_id`,
        [id],
      ),
    ]);

    const tsCatMap = new Map<string, bigint>(
      tsByCat.rows.map((r) => [r.cat as string, BigInt(r.s)]),
    );
    const accMap = new Map<string, bigint>();
    for (const q of [billByAcc, expByAcc, jlByAcc]) {
      for (const r of q.rows) {
        const k = r.account_id as string;
        accMap.set(k, (accMap.get(k) ?? 0n) + BigInt(r.s));
      }
    }

    const today = lagosDate(this.clock.now());
    const f = finMap.get(id) ?? { revenue: 0n, cost: 0n };
    const budget = BigInt(x.budget);
    const cmp = budgetComparison(budget, f.cost);
    const doneTasks = tasks.rows.filter((t) => t.status === 'done').length;

    return {
      id: x.id as string,
      code: x.code as string,
      name: x.name as string,
      clientId: (x.client_id as string | null) ?? null,
      clientName: (x.client_name as string | null) ?? null,
      managerId: (x.manager_id as string | null) ?? null,
      managerName: (x.manager_name as string | null) ?? null,
      branchId: (x.branch_id as string | null) ?? null,
      branchName: (x.branch_name as string | null) ?? null,
      startDate: isoDate(x.start_date),
      endDate: x.end_date ? isoDate(x.end_date) : null,
      budget: budget.toString(),
      status: x.status as string,
      description: (x.description as string | null) ?? null,
      revenue: f.revenue.toString(),
      cost: f.cost.toString(),
      profit: (f.revenue - f.cost).toString(),
      marginBps: marginBps(f.revenue, f.cost),
      variance: cmp.variance.toString(),
      overBudget: cmp.overBudget,
      utilisationBps: cmp.utilisationBps,
      progressPct: progressPercent(doneTasks, tasks.rows.length),
      budgetLines: bLines.rows.map((bl) => {
        const lineBudget = BigInt(bl.budget_amount);
        const actualFromTs = tsCatMap.get((bl.category as string).trim().toLowerCase()) ?? 0n;
        const actualFromAcc = bl.account_id ? (accMap.get(bl.account_id as string) ?? 0n) : 0n;
        const actual = actualFromTs + (actualFromAcc > 0n ? actualFromAcc : 0n);
        const lcmp = budgetComparison(lineBudget, actual);
        return {
          id: bl.id as string,
          category: bl.category as string,
          accountId: (bl.account_id as string | null) ?? null,
          accountCode: (bl.account_code as string | null) ?? null,
          accountName: (bl.account_name as string | null) ?? null,
          budgetAmount: lineBudget.toString(),
          actualAmount: actual.toString(),
          variance: lcmp.variance.toString(),
          overBudget: lcmp.overBudget,
          notes: (bl.notes as string | null) ?? null,
        };
      }),
      tasks: tasks.rows.map((t) => ({
        id: t.id as string,
        title: t.title as string,
        isMilestone: Boolean(t.is_milestone),
        ownerId: (t.owner_id as string | null) ?? null,
        ownerName: (t.owner_name as string | null) ?? null,
        dueDate: t.due_date ? isoDate(t.due_date) : null,
        status: t.status as 'todo' | 'in_progress' | 'done',
      })),
      timesheets: timesheets.rows.map((ts) => ({
        id: ts.id as string,
        employeeId: (ts.employee_id as string | null) ?? null,
        employeeName: (ts.employee_name as string | null) ?? null,
        workDate: isoDate(ts.work_date),
        hoursHundredths: Number(ts.hours_hundredths),
        hourlyRate: String(ts.hourly_rate),
        cost: String(ts.cost),
        category: ts.category as string,
        notes: (ts.notes as string | null) ?? null,
      })),
      linkedDocuments: {
        invoices: linkedInv.rows.map((d) => {
          const total = BigInt(d.total);
          const paid = BigInt(d.paid);
          const balance = d.status === 'issued' ? total - paid : 0n;
          // For payment follow-up: what is still owed, and how late it is.
          const payment =
            d.status !== 'issued'
              ? (d.status as 'draft' | 'cancelled')
              : balance <= 0n
                ? 'paid'
                : (d.due as string) < today
                  ? 'overdue'
                  : paid > 0n
                    ? 'partially_paid'
                    : 'unpaid';
          return {
            id: d.id as string,
            number: (d.number as string | null) ?? 'DRAFT',
            date: d.date as string,
            dueDate: d.due as string,
            amount: String(d.amount),
            total: total.toString(),
            paid: paid.toString(),
            balance: balance.toString(),
            status: d.status as string,
            paymentStatus: payment,
            contact: { id: d.contact_id as string, name: d.contact_name as string },
          };
        }),
        bills: linkedBills.rows.map((d) => ({
          id: d.id as string,
          number: (d.number as string | null) ?? 'DRAFT',
          date: d.date as string,
          amount: String(d.amount),
          status: d.status as string,
        })),
        expenses: linkedExp.rows.map((d) => ({
          id: d.id as string,
          number: (d.number as string | null) ?? null,
          title: d.title as string,
          date: d.date as string,
          amount: String(d.amount),
          status: d.status as string,
        })),
        requisitions: linkedReq.rows.map((d) => ({
          id: d.id as string,
          number: d.number as string,
          title: d.title as string,
          date: d.date as string,
          amount: String(d.amount),
          status: d.status as string,
        })),
        payrollRuns: linkedPay.rows.map((d) => ({
          id: d.id as string,
          period: `${d.period_year}-${String(d.period_month).padStart(2, '0')}`,
          amount: String(d.amount),
          status: d.status as string,
        })),
      },
    };
  }

  private async assertProjectInScope(tx: Tx, projectId: string, branchScope?: 'all' | string[]) {
    const r = (await tx.query(`SELECT id, code, branch_id FROM projects WHERE id=$1`, [projectId]))
      .rows[0];
    if (!r) throw fail('PROJECT_NOT_FOUND', 404, 'Project not found');
    assertBranchAllowed(branchScope, r.branch_id as string | null);
    return r as { id: string; code: string; branch_id: string | null };
  }

  getProject(tenantId: string, id: string, branchScope: 'all' | string[] = 'all') {
    return this.db.forTenant(tenantId, async (tx) => {
      const p = await this.getProjectIn(tx, id);
      assertBranchAllowed(branchScope, p.branchId);
      return p;
    });
  }

  async createProject(a: ProjectsActor, i: z.infer<typeof projectSchema>) {
    assertBranchAllowed(a.branchScope, i.branchId);
    if (i.endDate && i.endDate < i.startDate) {
      throw fail('INVALID_DATES', 422, 'End date cannot be earlier than start date');
    }
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        await this.assertWithinCeiling(tx, a.tenantId, i.budget);
        const id = randomUUID();
        await tx.query(
          `INSERT INTO projects
             (id, tenant_id, code, name, client_id, manager_id, branch_id, start_date, end_date,
              budget, status, description, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            id,
            a.tenantId,
            i.code.trim().toUpperCase(),
            i.name.trim(),
            i.clientId ?? null,
            i.managerId ?? a.userId,
            i.branchId ?? null,
            i.startDate,
            i.endDate ?? null,
            i.budget.toString(),
            i.status ?? 'planning',
            i.description?.trim() || null,
            a.userId,
          ],
        );
        await this.audit.record(tx, {
          module: 'projects',
          action: 'project_created',
          entityType: 'project',
          entityId: id,
          summary: `Project ${i.code.trim().toUpperCase()} (${i.name.trim()}) created`,
        });
        return this.getProjectIn(tx, id);
      });
    } catch (e) {
      if (isUnique(e, 'projects_code_uniq'))
        throw fail('DUPLICATE_PROJECT_CODE', 409, 'Another project already uses this code');
      throw e;
    }
  }

  async updateProject(a: ProjectsActor, id: string, i: z.infer<typeof updateProjectSchema>) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const cur = (await tx.query(`SELECT * FROM projects WHERE id=$1 FOR UPDATE`, [id])).rows[0];
        if (!cur) throw fail('PROJECT_NOT_FOUND', 404, 'Project not found');
        assertBranchAllowed(a.branchScope, cur.branch_id as string | null);
        if (i.branchId !== undefined) assertBranchAllowed(a.branchScope, i.branchId);
        if (i.budget !== undefined) await this.assertWithinCeiling(tx, a.tenantId, i.budget);
        const startDate = i.startDate ?? isoDate(cur.start_date);
        const endDate =
          i.endDate !== undefined ? i.endDate : cur.end_date ? isoDate(cur.end_date) : null;
        if (endDate && endDate < startDate) {
          throw fail('INVALID_DATES', 422, 'End date cannot be earlier than start date');
        }
        const nextCode = i.code?.trim().toUpperCase() ?? (cur.code as string);
        await tx.query(
          `UPDATE projects
              SET code=$2, name=$3, client_id=$4, manager_id=$5, branch_id=$6, start_date=$7,
                  end_date=$8, budget=$9, status=$10, description=$11, updated_at=now()
            WHERE id=$1`,
          [
            id,
            nextCode,
            i.name?.trim() ?? cur.name,
            i.clientId !== undefined ? i.clientId : cur.client_id,
            i.managerId !== undefined ? i.managerId : cur.manager_id,
            i.branchId !== undefined ? i.branchId : cur.branch_id,
            startDate,
            endDate,
            i.budget !== undefined ? i.budget.toString() : cur.budget,
            i.status ?? cur.status,
            i.description !== undefined ? i.description?.trim() || null : cur.description,
          ],
        );
        await this.audit.record(tx, {
          module: 'projects',
          action: 'project_updated',
          entityType: 'project',
          entityId: id,
          summary: `Project ${nextCode} updated`,
        });
        return this.getProjectIn(tx, id);
      });
    } catch (e) {
      if (isUnique(e, 'projects_code_uniq'))
        throw fail('DUPLICATE_PROJECT_CODE', 409, 'Another project already uses this code');
      throw e;
    }
  }

  // ---------------------------------------------------------------- budget lines, tasks, timesheets, linking

  async addBudgetLine(
    a: ProjectsActor,
    projectId: string,
    i: z.infer<typeof projectBudgetLineSchema>,
  ) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const prj = await this.assertProjectInScope(tx, projectId, a.branchScope);
        await tx.query(
          `INSERT INTO project_budget_lines (id, tenant_id, project_id, category, account_id, budget_amount, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [
            randomUUID(),
            a.tenantId,
            projectId,
            i.category.trim(),
            i.accountId ?? null,
            i.budgetAmount.toString(),
            i.notes?.trim() || null,
          ],
        );
        await this.audit.record(tx, {
          module: 'projects',
          action: 'budget_line_added',
          entityType: 'project',
          entityId: projectId,
          summary: `Added budget line ${i.category.trim()} to ${prj.code}`,
        });
        return this.getProjectIn(tx, projectId);
      });
    } catch (e) {
      if (isUnique(e, 'project_budget_lines_cat_uniq'))
        throw fail(
          'DUPLICATE_BUDGET_CATEGORY',
          409,
          'This project already has a budget line for that category',
        );
      throw e;
    }
  }

  async deleteBudgetLine(a: ProjectsActor, projectId: string, lineId: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const prj = await this.assertProjectInScope(tx, projectId, a.branchScope);
      const del = await tx.query(`DELETE FROM project_budget_lines WHERE id=$1 AND project_id=$2`, [
        lineId,
        projectId,
      ]);
      if (!del.rowCount) throw fail('BUDGET_LINE_NOT_FOUND', 404, 'Budget line not found');
      await this.audit.record(tx, {
        module: 'projects',
        action: 'budget_line_deleted',
        entityType: 'project',
        entityId: projectId,
        summary: `Removed budget line from ${prj.code}`,
      });
      return this.getProjectIn(tx, projectId);
    });
  }

  async addTask(a: ProjectsActor, projectId: string, i: z.infer<typeof projectTaskSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      await this.assertProjectInScope(tx, projectId, a.branchScope);
      const status = i.status ?? 'todo';
      await tx.query(
        `INSERT INTO project_tasks (id, tenant_id, project_id, title, is_milestone, owner_id, due_date, status, completed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          randomUUID(),
          a.tenantId,
          projectId,
          i.title.trim(),
          Boolean(i.isMilestone),
          i.ownerId ?? null,
          i.dueDate ?? null,
          status,
          status === 'done' ? new Date().toISOString() : null,
        ],
      );
      return this.getProjectIn(tx, projectId);
    });
  }

  async updateTask(
    a: ProjectsActor,
    projectId: string,
    taskId: string,
    i: z.infer<typeof updateProjectTaskSchema>,
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      await this.assertProjectInScope(tx, projectId, a.branchScope);
      const cur = (
        await tx.query(`SELECT * FROM project_tasks WHERE id=$1 AND project_id=$2 FOR UPDATE`, [
          taskId,
          projectId,
        ])
      ).rows[0];
      if (!cur) throw fail('TASK_NOT_FOUND', 404, 'Task not found');
      const nextStatus = i.status ?? (cur.status as string);
      await tx.query(
        `UPDATE project_tasks
            SET title=$2, is_milestone=$3, owner_id=$4, due_date=$5, status=$6,
                completed_at = CASE WHEN $6 = 'done' THEN COALESCE(completed_at, now()) ELSE NULL END
          WHERE id=$1`,
        [
          taskId,
          i.title?.trim() ?? cur.title,
          i.isMilestone ?? cur.is_milestone,
          i.ownerId !== undefined ? i.ownerId : cur.owner_id,
          i.dueDate !== undefined ? i.dueDate : cur.due_date,
          nextStatus,
        ],
      );
      return this.getProjectIn(tx, projectId);
    });
  }

  async deleteTask(a: ProjectsActor, projectId: string, taskId: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      await this.assertProjectInScope(tx, projectId, a.branchScope);
      const del = await tx.query(`DELETE FROM project_tasks WHERE id=$1 AND project_id=$2`, [
        taskId,
        projectId,
      ]);
      if (!del.rowCount) throw fail('TASK_NOT_FOUND', 404, 'Task not found');
      return this.getProjectIn(tx, projectId);
    });
  }

  async addTimesheet(
    a: ProjectsActor,
    projectId: string,
    i: z.infer<typeof projectTimesheetSchema>,
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const prj = await this.assertProjectInScope(tx, projectId, a.branchScope);
      const rate = i.hourlyRate ?? 0n;
      const cost = timesheetCost(i.hoursHundredths, rate);
      await tx.query(
        `INSERT INTO project_timesheets
           (id, tenant_id, project_id, employee_id, work_date, hours_hundredths, hourly_rate, cost, category, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          randomUUID(),
          a.tenantId,
          projectId,
          i.employeeId ?? null,
          i.workDate,
          i.hoursHundredths,
          rate.toString(),
          cost.toString(),
          i.category?.trim() || 'Labour',
          i.notes?.trim() || null,
          a.userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'projects',
        action: 'timesheet_logged',
        entityType: 'project',
        entityId: projectId,
        summary: `Logged ${(i.hoursHundredths / 100).toFixed(2)}h on ${prj.code}`,
      });
      return this.getProjectIn(tx, projectId);
    });
  }

  async deleteTimesheet(a: ProjectsActor, projectId: string, timesheetId: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const prj = await this.assertProjectInScope(tx, projectId, a.branchScope);
      const del = await tx.query(`DELETE FROM project_timesheets WHERE id=$1 AND project_id=$2`, [
        timesheetId,
        projectId,
      ]);
      if (!del.rowCount) throw fail('TIMESHEET_NOT_FOUND', 404, 'Timesheet entry not found');
      await this.audit.record(tx, {
        module: 'projects',
        action: 'timesheet_deleted',
        entityType: 'project',
        entityId: projectId,
        summary: `Deleted timesheet entry from ${prj.code}`,
      });
      return this.getProjectIn(tx, projectId);
    });
  }

  async linkDocument(
    a: ProjectsActor,
    projectId: string,
    i: z.infer<typeof linkProjectDocumentSchema>,
  ) {
    const meta = DOC_TABLES[i.docType];
    return this.db.forTenant(a.tenantId, async (tx) => {
      const prj = await this.assertProjectInScope(tx, projectId, a.branchScope);
      const upd = await tx.query(`UPDATE ${meta.table} SET project_id=$2 WHERE id=$1`, [
        i.docId,
        projectId,
      ]);
      if (!upd.rowCount) throw fail('DOCUMENT_NOT_FOUND', 404, `Linked ${meta.label} not found`);
      await this.audit.record(tx, {
        module: 'projects',
        action: 'document_linked',
        entityType: 'project',
        entityId: projectId,
        summary: `Linked ${meta.label} ${i.docId} to ${prj.code}`,
      });
      return this.getProjectIn(tx, projectId);
    });
  }

  async unlinkDocument(
    a: ProjectsActor,
    projectId: string,
    i: z.infer<typeof linkProjectDocumentSchema>,
  ) {
    const meta = DOC_TABLES[i.docType];
    return this.db.forTenant(a.tenantId, async (tx) => {
      const prj = await this.assertProjectInScope(tx, projectId, a.branchScope);
      const upd = await tx.query(
        `UPDATE ${meta.table} SET project_id = NULL WHERE id=$1 AND project_id=$2`,
        [i.docId, projectId],
      );
      if (!upd.rowCount) {
        throw fail('DOCUMENT_NOT_FOUND', 404, `That ${meta.label} is not linked to this project`);
      }
      await this.audit.record(tx, {
        module: 'projects',
        action: 'document_unlinked',
        entityType: 'project',
        entityId: projectId,
        summary: `Unlinked ${meta.label} ${i.docId} from ${prj.code}`,
      });
      return this.getProjectIn(tx, projectId);
    });
  }

  // ---------------------------------------------------------------- profitability report (PRJ-006)

  async profitability(tenantId: string, status?: string, branchScope: 'all' | string[] = 'all') {
    const { projects } = await this.listProjects(tenantId, { status }, branchScope);
    let totalBudget = 0n;
    let totalRevenue = 0n;
    let totalCost = 0n;
    for (const p of projects) {
      totalBudget += BigInt(p.budget);
      totalRevenue += BigInt(p.revenue);
      totalCost += BigInt(p.cost);
    }
    return {
      rows: projects,
      totals: {
        budget: totalBudget.toString(),
        revenue: totalRevenue.toString(),
        cost: totalCost.toString(),
        profit: (totalRevenue - totalCost).toString(),
        marginBps: marginBps(totalRevenue, totalCost),
      },
    };
  }

  async profitabilityDoc(
    tenantId: string,
    status?: string,
    branchScope: 'all' | string[] = 'all',
  ): Promise<TableDoc> {
    const [company, data] = await Promise.all([
      this.companyName(tenantId),
      this.profitability(tenantId, status, branchScope),
    ]);
    return {
      slug: 'project-profitability',
      company,
      title: 'Project profitability report',
      subtitle: status ? `Status: ${status}` : 'All projects',
      columns: [
        { key: 'code', label: 'Code', weight: 1 },
        { key: 'name', label: 'Project', weight: 2 },
        { key: 'status', label: 'Status', weight: 1 },
        { key: 'budget', label: 'Budget', kind: 'money', weight: 1.3 },
        { key: 'revenue', label: 'Revenue', kind: 'money', weight: 1.3 },
        { key: 'cost', label: 'Cost', kind: 'money', weight: 1.3 },
        { key: 'profit', label: 'Profit', kind: 'money', weight: 1.3 },
        { key: 'margin', label: 'Margin', weight: 1 },
      ],
      rows: [
        ...data.rows.map((r) => ({
          cells: {
            code: r.code,
            name: r.name,
            status: r.status,
            budget: r.budget,
            revenue: r.revenue,
            cost: r.cost,
            profit: r.profit,
            margin: r.marginBps === null ? '—' : `${(r.marginBps / 100).toFixed(1)}%`,
          },
        })),
        {
          style: 'total',
          cells: {
            code: 'TOTAL',
            name: `${data.rows.length} project(s)`,
            status: '',
            budget: data.totals.budget,
            revenue: data.totals.revenue,
            cost: data.totals.cost,
            profit: data.totals.profit,
            margin:
              data.totals.marginBps === null ? '—' : `${(data.totals.marginBps / 100).toFixed(1)}%`,
          },
        },
      ],
    };
  }
}
