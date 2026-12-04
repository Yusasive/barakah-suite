import { Controller, Get, Inject, Query } from '@nestjs/common';
import { z } from 'zod';
import { EntitlementsService } from '../access/entitlements.service.js';
import { TenantMember } from '../access/require.decorators.js';
import { BankingService } from '../accounting/banking.service.js';
import { PurchasesService } from '../accounting/purchases.service.js';
import { SalesService } from '../accounting/sales.service.js';
import { AssetsService } from '../assets/assets.service.js';
import { DomainError } from '../common/domain-error.js';
import { currentContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { DbService } from '../db/db.service.js';
import { CrmService } from '../crm/crm.service.js';
import { HrService } from '../hr/hr.service.js';
import { InventoryReportsService } from '../inventory/inventory-reports.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { ReportsService } from '../reports/reports.service.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const summaryQuery = z
  .object({
    from: isoDate.optional(),
    to: isoDate.optional(),
  })
  .strict();

function lagosToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/**
 * Aggregated BFF endpoint for /dashboard: collapses up to 11 parallel browser requests (and their
 * repeated guard checks + full-list payloads) into a single permission- and module-scoped response.
 */
@Controller('dashboard')
export class DashboardController {
  constructor(
    @Inject(EntitlementsService) private readonly entitlements: EntitlementsService,
    @Inject(SalesService) private readonly sales: SalesService,
    @Inject(PurchasesService) private readonly purchases: PurchasesService,
    @Inject(BankingService) private readonly banking: BankingService,
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(CrmService) private readonly crm: CrmService,
    @Inject(InventoryReportsService) private readonly invReports: InventoryReportsService,
    @Inject(HrService) private readonly hr: HrService,
    @Inject(AssetsService) private readonly assets: AssetsService,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(DbService) private readonly db: DbService,
  ) {}

  @Get('summary')
  @TenantMember()
  async summary(@Query(new ZodValidationPipe(summaryQuery)) q: z.infer<typeof summaryQuery>) {
    const c = currentContext();
    if (!c?.tenantId || !c.userId || !c.permissions)
      throw new DomainError('NO_COMPANY_SELECTED', 403, 'Choose a company to continue');

    const tenantId = c.tenantId;
    const branchScope = c.branchScope ?? 'all';
    const perms = c.permissions;
    const plan = await this.entitlements.snapshot(tenantId);
    const hasMod = (m: string) => plan.modules.has(m);
    const can = (p: string) => perms.has(p);

    const today = q.to ?? lagosToday();
    const from = q.from ?? `${today.slice(0, 8)}01`;

    const canReports = can('reports:report:read') && can('accounting:invoice:read');
    const canBanks = can('accounting:bank_reconciliation:read');
    const canInvoices = can('accounting:invoice:read');
    const canCrm = hasMod('crm') && can('crm:lead:read');
    const canInv = hasMod('inventory') && can('inventory:item:read');
    const canHr = hasMod('hr') && can('hr:leave:read');
    const canAssets = hasMod('assets') && can('assets:asset:read');
    const canProjects = hasMod('projects') && can('projects:project:read');

    const [
      receivables,
      payables,
      profit,
      cash,
      overdue,
      recent,
      crmSummary,
      lowStock,
      pendingLeave,
      maintDue,
      activeProjects,
      sellers,
    ] = await Promise.all([
      canReports ? this.sales.ageing(tenantId, today) : Promise.resolve(null),
      canReports ? this.purchases.ageing(tenantId, today) : Promise.resolve(null),
      canReports
        ? this.reports.profitAndLoss(tenantId, { from, to: today }).then((r) => ({
            netProfit: r.json.netProfit,
          }))
        : Promise.resolve(null),
      canBanks
        ? this.banking.cashAndBank({
            tenantId,
            userId: c.userId,
          })
        : Promise.resolve(null),
      canInvoices
        ? this.sales.list(tenantId, { status: 'overdue', limit: 200 })
        : Promise.resolve(null),
      canInvoices ? this.sales.list(tenantId, { limit: 5 }) : Promise.resolve(null),
      canCrm ? this.crm.summary(tenantId) : Promise.resolve(null),
      canInv ? this.invReports.lowStock(tenantId) : Promise.resolve(null),
      canHr
        ? this.hr.listLeaveRequests(tenantId, { status: 'pending' }, branchScope)
        : Promise.resolve(null),
      canAssets ? this.assets.maintenanceDue(tenantId, branchScope) : Promise.resolve(null),
      canProjects
        ? this.projects.listProjects(tenantId, { status: 'active', limit: 200 }, branchScope)
        : Promise.resolve(null),
      // the sales people ranked by what they sold this month (from the Sales by sales person report)
      canReports
        ? this.reports.salesByPerson(tenantId, { from, to: today }).then((r) => r.json)
        : Promise.resolve(null),
    ]);
    const named = sellers ? sellers.people.filter((p) => p.salesPersonId) : [];
    const totalSales = named.reduce((t, p) => t + BigInt(p.sales), 0n);

    return {
      receivables: receivables ? { totals: receivables.totals } : null,
      payables: payables ? { totals: payables.totals } : null,
      profit,
      cash: cash ? { total: cash.total } : null,
      overdueCount: overdue ? overdue.invoices.length : null,
      recentInvoices: recent ? recent.invoices : null,
      crmSummary: crmSummary
        ? {
            overdueActivities: crmSummary.overdueActivities,
            openLeads: crmSummary.openLeads,
          }
        : null,
      lowStockCount: lowStock ? lowStock.items.length : null,
      pendingLeaveCount: pendingLeave ? pendingLeave.requests.length : null,
      maintenanceDueCount: maintDue ? maintDue.count : null,
      topSellers: sellers
        ? {
            from,
            to: today,
            people: named.slice(0, 5).map((p, i) => ({
              rank: i + 1,
              salesPersonId: p.salesPersonId,
              name: p.name,
              invoices: p.invoices,
              sales: p.sales,
              collected: p.collected,
              // share of the named sales people's total, in whole percent
              share: totalSales > 0n ? Number((BigInt(p.sales) * 100n) / totalSales) : 0,
            })),
            unassignedSales: sellers.people.find((p) => !p.salesPersonId)?.sales ?? '0',
          }
        : null,
      overBudgetProjectsCount: activeProjects
        ? activeProjects.projects.filter((p) => p.overBudget).length
        : null,
    };
  }

  @Get('search')
  @TenantMember()
  async globalSearch(@Query('q') rawQ?: string) {
    const c = currentContext();
    if (!c?.tenantId)
      throw new DomainError('NO_COMPANY_SELECTED', 403, 'Choose a company to continue');
    const q = (rawQ ?? '').trim();
    if (q.length < 2) return { query: q, results: [] };
    const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;

    return this.db.forTenant(c.tenantId, async (tx) => {
      const [inv, bill, contact, item, emp, proj, doc] = await Promise.all([
        tx.query(
          `SELECT id, COALESCE(number, 'DRAFT') AS title, status AS subtitle, '/accounting/sales' AS href
             FROM sales_invoices
            WHERE (COALESCE(number, '') ILIKE $1 OR COALESCE(notes, '') ILIKE $1)
            ORDER BY created_at DESC LIMIT 5`,
          [like],
        ),
        tx.query(
          `SELECT id, COALESCE(number, COALESCE(supplier_ref, 'DRAFT')) AS title, status AS subtitle, '/accounting/purchases' AS href
             FROM bills
            WHERE (COALESCE(number, '') ILIKE $1 OR COALESCE(supplier_ref, '') ILIKE $1 OR COALESCE(notes, '') ILIKE $1)
            ORDER BY created_at DESC LIMIT 5`,
          [like],
        ),
        tx.query(
          `SELECT id, name AS title, COALESCE(email, phone, '') AS subtitle,
                  CASE WHEN is_customer THEN '/accounting/sales' ELSE '/accounting/purchases' END AS href
             FROM contacts
            WHERE name ILIKE $1 OR COALESCE(email, '') ILIKE $1
            ORDER BY name ASC LIMIT 5`,
          [like],
        ),
        tx.query(
          `SELECT id, name AS title, COALESCE(sku, '') AS subtitle, '/inventory' AS href
             FROM items
            WHERE name ILIKE $1 OR COALESCE(sku, '') ILIKE $1
            ORDER BY name ASC LIMIT 5`,
          [like],
        ),
        tx.query(
          `SELECT id, full_name AS title, staff_no AS subtitle, '/hr' AS href
             FROM employees
            WHERE full_name ILIKE $1 OR staff_no ILIKE $1
            ORDER BY full_name ASC LIMIT 5`,
          [like],
        ),
        tx.query(
          `SELECT id, name AS title, code AS subtitle, '/projects' AS href
             FROM projects
            WHERE name ILIKE $1 OR code ILIKE $1
            ORDER BY created_at DESC LIMIT 5`,
          [like],
        ),
        tx.query(
          `SELECT id, title, category AS subtitle, '/documents' AS href
             FROM tenant_documents
            WHERE title ILIKE $1 OR file_name ILIKE $1
            ORDER BY created_at DESC LIMIT 5`,
          [like],
        ),
      ]);

      const tag = (
        type: string,
        rows: Array<{ id: string; title: string; subtitle: string; href: string }>,
      ) => rows.map((r) => ({ ...r, type }));

      return {
        query: q,
        results: [
          ...tag('invoice', inv.rows),
          ...tag('bill', bill.rows),
          ...tag('contact', contact.rows),
          ...tag('item', item.rows),
          ...tag('employee', emp.rows),
          ...tag('project', proj.rows),
          ...tag('document', doc.rows),
        ],
      };
    });
  }
}
