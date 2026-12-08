import { Inject, Injectable, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../common/clock.js';
import { DomainError } from '../common/domain-error.js';
import { DbService, type Tx } from '../db/db.service.js';
import { lagosDate } from '../accounting/shared.js';
import { ExportService } from './export.service.js';
import {
  type AccountTotals,
  balanceSheet,
  fiscalYearStart,
  profitAndLoss,
  cashFlow,
  runningLedger,
  trialBalance,
  vatPosition,
} from './statements.logic.js';
import { safeFileName, type TableDoc } from './table-doc.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);
export type Format = 'json' | 'xlsx' | 'pdf';
const s = (v: bigint) => v.toString();
const money = (v: bigint) => v;

const milli = (m: string) => {
  const v = BigInt(m);
  const f = (v % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return `${v / 1000n}${f ? `.${f}` : ''}`;
};

const MIME: Record<Exclude<Format, 'json'>, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

@Injectable()
export class ReportOutput {
  constructor(
    @Inject(ExportService) private readonly exp: ExportService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  async respond(
    res: Response,
    a: { tenantId: string; userId: string; permissions: ReadonlySet<string> },
    format: Format | undefined,
    json: unknown,
    doc: () => Promise<TableDoc>,
    exportPermission = 'reports:report:export',
  ) {
    if (!format || format === 'json') return json;
    if (!a.permissions.has(exportPermission))
      throw fail('FORBIDDEN', 403, 'You do not have permission to export this');
    const d = await doc();
    const buf =
      format === 'xlsx' ? await this.exp.xlsx(d) : await this.exp.pdf(d, this.clock.now());
    await this.audit.recordStandalone({
      module: 'reports',
      action: 'report_exported',
      category: 'data',
      entityType: 'report',
      summary: `${d.title} exported as ${format.toUpperCase()}`,
      tenantId: a.tenantId,
      actorId: a.userId,
    });
    res.setHeader('Content-Type', MIME[format]);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeFileName(d.slug)}.${format}"`,
    );
    return new StreamableFile(buf);
  }
}

@Injectable()
export class ReportsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}
  private today = () => lagosDate(this.clock.now());

  private async company(tx: Tx): Promise<{ name: string; fyStart: number }> {
    const t = (await tx.query(`SELECT name, fiscal_year_start_month FROM tenants LIMIT 1`)).rows[0];
    return { name: t.name, fyStart: t.fiscal_year_start_month };
  }

  private async totals(tx: Tx, from: string | null, to: string): Promise<AccountTotals[]> {
    const r = await tx.query(
      `SELECT a.id, a.code, a.name, a.type, a.subtype, COALESCE(t.d,0) AS debit, COALESCE(t.c,0) AS credit
         FROM accounts a LEFT JOIN (SELECT jl.account_id, SUM(jl.debit) AS d, SUM(jl.credit) AS c FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
                                     WHERE ($1::date IS NULL OR je.entry_date >= $1::date) AND je.entry_date <= $2::date GROUP BY jl.account_id) t ON t.account_id = a.id
        ORDER BY a.code`,
      [from, to],
    );
    return r.rows.map((x) => ({
      id: x.id,
      code: x.code,
      name: x.name,
      type: x.type,
      subtype: x.subtype,
      debit: BigInt(x.debit),
      credit: BigInt(x.credit),
    }));
  }

  private async cashTotals(tx: Tx, from: string | null, to: string): Promise<AccountTotals[]> {
    const r = await tx.query(
      `WITH base AS (
         SELECT jl.account_id, SUM(jl.debit) AS d, SUM(jl.credit) AS c
           FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id JOIN accounts a ON a.id = jl.account_id
           LEFT JOIN expense_claims ec ON je.source_type = 'expense' AND ec.id = je.source_id
          WHERE ($1::date IS NULL OR je.entry_date >= $1::date) AND je.entry_date <= $2::date
            AND (je.source_type NOT IN ('sales_invoice','credit_note','bill','supplier_credit_note','expense','expense_reimbursement')
                 OR (je.source_type = 'sales_invoice' AND a.type = 'expense')
                 OR (je.source_type = 'expense' AND ec.paid_by = 'company'))
          GROUP BY jl.account_id),
       paid_in AS (
         SELECT i.id, i.total,
                COALESCE(SUM(al.amount) FILTER (WHERE r.received_date <= $2::date), 0) AS cum_to,
                COALESCE(SUM(al.amount) FILTER (WHERE $1::date IS NOT NULL AND r.received_date < $1::date), 0) AS cum_before
           FROM sales_invoices i JOIN allocations al ON al.invoice_id = i.id AND al.source_type = 'receipt'
           JOIN receipts r ON r.id = al.source_id WHERE i.status = 'issued' GROUP BY i.id),
       revenue AS (
         SELECT COALESCE(l.revenue_account_id, m.account_id) AS account_id,
                COALESCE(SUM(ROUND(p.cum_to::numeric * l.net / p.total) - ROUND(p.cum_before::numeric * l.net / p.total)), 0)::bigint AS amt
           FROM paid_in p JOIN sales_invoice_lines l ON l.invoice_id = p.id
           JOIN account_mappings m ON m.key = 'SALES_REVENUE' GROUP BY 1),
       paid_out AS (
         SELECT b.id AS bill_id, b.total,
                COALESCE(SUM(pa.amount) FILTER (WHERE p.payment_date <= $2::date), 0) AS cum_to,
                COALESCE(SUM(pa.amount) FILTER (WHERE $1::date IS NOT NULL AND p.payment_date < $1::date), 0) AS cum_before
           FROM bills b JOIN payables_allocations pa ON pa.bill_id = b.id AND pa.source_type = 'payment'
           JOIN supplier_payments p ON p.id = pa.source_id WHERE b.status = 'posted' GROUP BY b.id),
       bill_cost AS (
         SELECT l.account_id, COALESCE(SUM(ROUND(po.cum_to::numeric * l.net / po.total) - ROUND(po.cum_before::numeric * l.net / po.total)), 0)::bigint AS amt
           FROM paid_out po JOIN bill_lines l ON l.bill_id = po.bill_id GROUP BY l.account_id),
       repaid AS (
         SELECT ec.category_id AS account_id, SUM(ec.amount)::bigint AS amt
           FROM expense_claims ec JOIN journal_entries je ON je.id = ec.reimbursed_entry_id
          WHERE ec.paid_by = 'employee' AND ($1::date IS NULL OR je.entry_date >= $1::date) AND je.entry_date <= $2::date
          GROUP BY ec.category_id)
       SELECT a.id, a.code, a.name, a.type, a.subtype,
              COALESCE(b.d, 0) + COALESCE(bc.amt, 0) + COALESCE(rp.amt, 0) AS debit,
              COALESCE(b.c, 0) + COALESCE(rv.amt, 0) AS credit
         FROM accounts a
         LEFT JOIN base b ON b.account_id = a.id LEFT JOIN revenue rv ON rv.account_id = a.id
         LEFT JOIN bill_cost bc ON bc.account_id = a.id LEFT JOIN repaid rp ON rp.account_id = a.id
        ORDER BY a.code`,
      [from, to],
    );
    return r.rows.map((x) => ({
      id: x.id,
      code: x.code,
      name: x.name,
      type: x.type,
      subtype: x.subtype,
      debit: BigInt(x.debit),
      credit: BigInt(x.credit),
    }));
  }

  private checkRange(from: string, to: string) {
    if (from > to) throw fail('INVALID_RANGE', 422, 'The start date is after the end date');
  }

  // ------------------------------------------------------------ trial balance
  async trialBalance(tenantId: string, asOf?: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const date = asOf ?? this.today();
      const co = await this.company(tx);
      const tb = trialBalance(await this.totals(tx, null, date));
      const json = {
        asOf: date,
        lines: tb.lines.map((l) => ({
          accountId: l.id,
          code: l.code,
          name: l.name,
          type: l.type,
          debit: s(l.debit),
          credit: s(l.credit),
        })),
        totalDebit: s(tb.totalDebit),
        totalCredit: s(tb.totalCredit),
        balanced: tb.balanced,
      };
      const doc: TableDoc = {
        company: co.name,
        title: 'Trial balance',
        subtitle: `As at ${date}. Amounts in naira`,
        slug: `trial-balance-${date}`,
        columns: [
          { key: 'code', label: 'Code', weight: 1 },
          { key: 'name', label: 'Account', weight: 5 },
          { key: 'type', label: 'Type', weight: 2 },
          { key: 'debit', label: 'Debit', kind: 'money', weight: 3 },
          { key: 'credit', label: 'Credit', kind: 'money', weight: 3 },
        ],
        rows: [
          ...tb.lines.map((l) => ({
            cells: {
              code: l.code,
              name: l.name,
              type: l.type,
              debit: money(l.debit),
              credit: money(l.credit),
            },
          })),
          {
            style: 'total' as const,
            cells: { name: 'Total', debit: money(tb.totalDebit), credit: money(tb.totalCredit) },
          },
        ],
        notes: tb.balanced ? [] : ['WARNING: debits and credits do not agree.'],
      };
      return { json, doc };
    });
  }

  // ---------------------------------------------------------- profit and loss
  async profitAndLoss(
    tenantId: string,
    q: { from?: string; to?: string; basis?: 'accrual' | 'cash' },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const co = await this.company(tx);
      const to = q.to ?? this.today();
      const from = q.from ?? fiscalYearStart(to, co.fyStart);
      this.checkRange(from, to);
      const basis =
        q.basis ??
        ((await tx.query(`SELECT accounting_method FROM tenant_settings`)).rows[0]
          ?.accounting_method as 'accrual' | 'cash' | undefined) ??
        'accrual';
      const pl = profitAndLoss(
        basis === 'cash' ? await this.cashTotals(tx, from, to) : await this.totals(tx, from, to),
      );
      const lines = (xs: typeof pl.income.lines) =>
        xs.map((l) => ({ accountId: l.id, code: l.code, name: l.name, amount: s(l.amount) }));
      const json = {
        from,
        to,
        basis,
        income: { lines: lines(pl.income.lines), total: s(pl.income.total) },
        expenses: { lines: lines(pl.expenses.lines), total: s(pl.expenses.total) },
        costOfSales: { lines: lines(pl.costOfSales.lines), total: s(pl.costOfSales.total) },
        grossProfit: s(pl.grossProfit),
        operatingExpenses: { lines: lines(pl.operating.lines), total: s(pl.operating.total) },
        netProfit: s(pl.netProfit),
      };
      const row = (l: { code: string; name: string; amount: bigint }) => ({
        cells: { code: l.code, name: l.name, amount: money(l.amount) },
      });
      const doc: TableDoc = {
        company: co.name,
        title: 'Profit and loss',
        subtitle: `${from} to ${to}. ${basis === 'cash' ? 'Cash basis' : 'Accrual basis'}. Amounts in naira`,
        slug: `profit-and-loss-${from}-to-${to}`,
        columns: [
          { key: 'code', label: 'Code', weight: 1 },
          { key: 'name', label: 'Account', weight: 6 },
          { key: 'amount', label: 'Amount', kind: 'money', weight: 3 },
        ],
        rows: [
          { style: 'heading', cells: { name: 'Sales revenue' } },
          ...pl.income.lines.map(row),
          { style: 'subtotal', cells: { name: 'Total revenue', amount: money(pl.income.total) } },
          { style: 'heading', cells: { name: 'Cost of goods sold' } },
          ...pl.costOfSales.lines.map(row),
          {
            style: 'subtotal',
            cells: { name: 'Total cost of goods sold', amount: money(pl.costOfSales.total) },
          },
          { style: 'subtotal', cells: { name: 'Gross profit', amount: money(pl.grossProfit) } },
          { style: 'heading', cells: { name: 'Operating expenses' } },
          ...pl.operating.lines.map(row),
          {
            style: 'subtotal',
            cells: { name: 'Total operating expenses', amount: money(pl.operating.total) },
          },
          {
            style: 'total',
            cells: {
              name: pl.netProfit >= 0n ? 'Net profit' : 'Net loss',
              amount: money(pl.netProfit),
            },
          },
        ],
      };
      return { json, doc };
    });
  }

  // ------------------------------------------------------------ balance sheet
  async balanceSheet(tenantId: string, asOf?: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const date = asOf ?? this.today();
      const co = await this.company(tx);
      const bs = balanceSheet(await this.totals(tx, null, date));
      const lines = (xs: typeof bs.assets.lines) =>
        xs.map((l) => ({ accountId: l.id, code: l.code, name: l.name, amount: s(l.amount) }));
      const json = {
        asOf: date,
        assets: { lines: lines(bs.assets.lines), total: s(bs.assets.total) },
        liabilities: { lines: lines(bs.liabilities.lines), total: s(bs.liabilities.total) },
        equity: {
          lines: lines(bs.equity.lines),
          earningsToDate: s(bs.earnings),
          total: s(bs.totalEquity),
        },
        totalLiabilitiesAndEquity: s(bs.totalLiabilitiesAndEquity),
        balanced: bs.balanced,
      };
      const row = (l: { code: string; name: string; amount: bigint }) => ({
        cells: { code: l.code, name: l.name, amount: money(l.amount) },
      });
      const doc: TableDoc = {
        company: co.name,
        title: 'Balance sheet',
        subtitle: `As at ${date}. Amounts in naira`,
        slug: `balance-sheet-${date}`,
        columns: [
          { key: 'code', label: 'Code', weight: 1 },
          { key: 'name', label: 'Account', weight: 6 },
          { key: 'amount', label: 'Amount', kind: 'money', weight: 3 },
        ],
        rows: [
          { style: 'heading', cells: { name: 'Assets' } },
          ...bs.assets.lines.map(row),
          { style: 'subtotal', cells: { name: 'Total assets', amount: money(bs.assets.total) } },
          { style: 'heading', cells: { name: 'Liabilities' } },
          ...bs.liabilities.lines.map(row),
          {
            style: 'subtotal',
            cells: { name: 'Total liabilities', amount: money(bs.liabilities.total) },
          },
          { style: 'heading', cells: { name: 'Equity' } },
          ...bs.equity.lines.map(row),
          { cells: { name: 'Earnings to date (not yet closed)', amount: money(bs.earnings) } },
          { style: 'subtotal', cells: { name: 'Total equity', amount: money(bs.totalEquity) } },
          {
            style: 'total',
            cells: {
              name: 'Total liabilities and equity',
              amount: money(bs.totalLiabilitiesAndEquity),
            },
          },
        ],
        notes: bs.balanced ? [] : ['WARNING: assets do not equal liabilities plus equity.'],
      };
      return { json, doc };
    });
  }

  // -------------------------------------------------------------- VAT summary

  async vatSummary(tenantId: string, q: { from?: string; to?: string }) {
    return this.db.forTenant(tenantId, async (tx) => {
      const co = await this.company(tx);
      const to = q.to ?? this.today();
      const from = q.from ?? fiscalYearStart(to, co.fyStart);
      this.checkRange(from, to);
      const mv = async (key: string) => {
        const r = (
          await tx.query(
            `SELECT COALESCE(SUM(jl.debit),0) AS d, COALESCE(SUM(jl.credit),0) AS c FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id JOIN account_mappings am ON am.account_id = jl.account_id AND am.key=$3 WHERE je.entry_date BETWEEN $1::date AND $2::date`,
            [from, to, key],
          )
        ).rows[0];
        return { debit: BigInt(r.d), credit: BigInt(r.c) };
      };
      const out = await mv('VAT_OUTPUT');
      const inn = await mv('VAT_INPUT');
      const v = vatPosition(out.credit - out.debit, inn.debit - inn.credit);
      // For reference: what the documents in the period say.
      const sales = (
        await tx.query(
          `SELECT COALESCE(SUM(net_total),0) AS net, COALESCE(SUM(vat_total),0) AS vat, COUNT(*)::int AS n FROM sales_invoices WHERE status='issued' AND issue_date BETWEEN $1::date AND $2::date`,
          [from, to],
        )
      ).rows[0];
      const credits = (
        await tx.query(
          `SELECT COALESCE(SUM(net_total),0) AS net, COALESCE(SUM(vat_total),0) AS vat FROM credit_notes WHERE status='issued' AND issue_date BETWEEN $1::date AND $2::date`,
          [from, to],
        )
      ).rows[0];
      const buys = (
        await tx.query(
          `SELECT COALESCE(SUM(net_total),0) AS net, COALESCE(SUM(vat_total),0) AS vat, COUNT(*)::int AS n FROM bills WHERE status='posted' AND bill_date BETWEEN $1::date AND $2::date`,
          [from, to],
        )
      ).rows[0];
      const supCredits = (
        await tx.query(
          `SELECT COALESCE(SUM(net_total),0) AS net, COALESCE(SUM(vat_total),0) AS vat FROM supplier_credit_notes WHERE status='issued' AND issue_date BETWEEN $1::date AND $2::date`,
          [from, to],
        )
      ).rows[0];
      const salesNet = BigInt(sales.net) - BigInt(credits.net);
      const purchasesNet = BigInt(buys.net) - BigInt(supCredits.net);
      // The other taxes the books carry: what payroll deducted for the tax office and funds, and withholding tax.
      // Each is a liability: credits are what was deducted or charged, debits what was paid over; the rest is still owed.
      const other: Array<{
        key: string;
        label: string;
        deducted: bigint;
        paid: bigint;
        owed: bigint;
      }> = [];
      for (const [key, label] of [
        ['PAYE_PAYABLE', 'PAYE (staff income tax)'],
        ['PENSION_PAYABLE', 'Pension'],
        ['NHF_PAYABLE', 'National Housing Fund (NHF)'],
      ] as const) {
        const m = await mv(key);
        if (m.debit || m.credit)
          other.push({ key, label, deducted: m.credit, paid: m.debit, owed: m.credit - m.debit });
      }
      // Withholding tax has no fixed account: every ledger account named for it counts, whether it holds WHT
      // deducted from suppliers (owed to the tax office) or WHT customers deducted from you (a credit to claim).
      const wht = (
        await tx.query(
          `SELECT a.id, a.code, a.name, a.type,
                  COALESCE(SUM(jl.debit),0) AS d, COALESCE(SUM(jl.credit),0) AS c
             FROM accounts a
             LEFT JOIN journal_lines jl ON jl.account_id = a.id
             LEFT JOIN journal_entries je ON je.id = jl.entry_id
            WHERE (a.name ILIKE '%withholding%' OR a.name ~* '\\mWHT\\M')
              AND (je.id IS NULL OR je.entry_date BETWEEN $1::date AND $2::date)
            GROUP BY a.id, a.code, a.name, a.type
            ORDER BY a.code`,
          [from, to],
        )
      ).rows;
      for (const r of wht) {
        const d = BigInt(r.d);
        const c = BigInt(r.c);
        if (!d && !c) continue;
        const asset = r.type === 'asset';
        other.push({
          key: `WHT:${r.id}`,
          label: `Withholding tax: ${r.code} ${r.name}${asset ? ' (credit to claim)' : ''}`,
          deducted: asset ? d : c,
          paid: asset ? c : d,
          owed: asset ? d - c : c - d,
        });
      }
      const json = {
        from,
        to,
        outputVat: s(v.outputVat),
        inputVat: s(v.inputVat),
        netPayable: s(v.netPayable),
        position: v.netPayable >= 0n ? 'payable' : 'refundable',
        otherTaxes: other.map((o) => ({
          key: o.key,
          label: o.label,
          deducted: s(o.deducted),
          paid: s(o.paid),
          owed: s(o.owed),
        })),
        whtAccounts: wht.length,
        documents: {
          invoices: sales.n,
          salesNet: s(salesNet),
          bills: buys.n,
          purchasesNet: s(purchasesNet),
        },
      };
      const doc: TableDoc = {
        company: co.name,
        title: 'Tax summary',
        subtitle: `${from} to ${to}. Amounts in naira`,
        slug: `tax-summary-${from}-to-${to}`,
        columns: [
          { key: 'item', label: 'Item', weight: 6 },
          { key: 'amount', label: 'Amount', kind: 'money', weight: 3 },
        ],
        rows: [
          {
            cells: {
              item: 'Output VAT (charged on sales, less credit notes)',
              amount: money(v.outputVat),
            },
          },
          {
            cells: {
              item: 'Input VAT (paid on purchases, less supplier credits)',
              amount: money(v.inputVat),
            },
          },
          {
            style: 'total',
            cells: {
              item: v.netPayable >= 0n ? 'VAT payable' : 'VAT refundable',
              amount: money(v.netPayable < 0n ? -v.netPayable : v.netPayable),
            },
          },
          ...(other.length
            ? [
                {
                  style: 'heading' as const,
                  cells: { item: 'Other taxes (deducted, paid over, still owed)' },
                },
                ...other.map((o) => ({
                  cells: {
                    item: `${o.label}: deducted ${money(o.deducted)}, paid ${money(o.paid)}`,
                    amount: money(o.owed),
                  },
                })),
              ]
            : []),
          { style: 'heading', cells: { item: 'For reference, from the documents in the period' } },
          {
            style: 'muted',
            cells: {
              item: `Sales (${sales.n} invoices, net of credit notes), excluding VAT`,
              amount: money(salesNet),
            },
          },
          {
            style: 'muted',
            cells: {
              item: `Purchases (${buys.n} bills, net of supplier credits), excluding VAT`,
              amount: money(purchasesNet),
            },
          },
        ],
        notes: [
          'Output and input VAT come from the VAT accounts in the ledger. Rates are 7.5% unless a line was marked exempt.',
          'PAYE, pension and NHF come from payroll postings. Withholding tax comes from ledger accounts named for it.',
        ],
      };
      return { json, doc };
    });
  }

  // ---------------------------------------------------------- sales analytics

  async salesAnalytics(tenantId: string, q: { from?: string; to?: string }) {
    return this.db.forTenant(tenantId, async (tx) => {
      const co = await this.company(tx);
      const to = q.to ?? this.today();
      const from = q.from ?? fiscalYearStart(to, co.fyStart);
      this.checkRange(from, to);
      const r = await tx.query(
        `SELECT lower(btrim(l.description)) AS k, min(l.description) AS item, SUM(l.quantity_milli) AS qty, SUM(l.net) AS sales,
                COALESCE(SUM(l.net) FILTER (WHERE l.unit_cost IS NOT NULL), 0) AS costed_sales,
                COALESCE(SUM(ROUND(l.unit_cost::numeric * l.quantity_milli / 1000)) FILTER (WHERE l.unit_cost IS NOT NULL), 0) AS cost
           FROM sales_invoice_lines l JOIN sales_invoices i ON i.id = l.invoice_id AND i.tenant_id = l.tenant_id
          WHERE i.status = 'issued' AND i.issue_date BETWEEN $1::date AND $2::date
          GROUP BY lower(btrim(l.description)) ORDER BY SUM(l.quantity_milli) DESC, 1 LIMIT 500`,
        [from, to],
      );
      // Credit notes in the period take their (VAT-free) amount off the item they name; ones that name no item are totalled apart.
      const cr = await tx.query(
        `SELECT lower(btrim(l->>'description')) AS k, SUM((l->>'net')::bigint) AS net
           FROM credit_notes c, jsonb_array_elements(c.lines) l
          WHERE c.status = 'issued' AND c.issue_date BETWEEN $1::date AND $2::date GROUP BY 1`,
        [from, to],
      );
      const credited = new Map<string, bigint>(cr.rows.map((x) => [x.k as string, BigInt(x.net)]));
      const totalCredits = [...credited.values()].reduce((t, v) => t + v, 0n);
      let matchedCredits = 0n;
      const items = r.rows.map((x) => {
        const credit = credited.get(x.k as string) ?? 0n;
        matchedCredits += credit;
        const sales = BigInt(x.sales) - credit;
        const costedSales = BigInt(x.costed_sales) - credit;
        const cost = BigInt(x.cost);
        return {
          item: x.item as string,
          quantityMilli: String(x.qty),
          sales,
          cost,
          profit: costedSales - cost,
          costKnown: costedSales > 0n || sales === 0n,
        };
      });
      const inv = (
        await tx.query(
          `SELECT COUNT(*)::int AS n, COALESCE(SUM(net_total),0) AS net FROM sales_invoices WHERE status='issued' AND issue_date BETWEEN $1::date AND $2::date`,
          [from, to],
        )
      ).rows[0];
      const otherCredits = totalCredits - matchedCredits;
      const totalCost = items.reduce((t, x) => t + x.cost, 0n);
      const totalProfit = items.reduce((t, x) => t + x.profit, 0n) - otherCredits;
      const uncosted = items.filter((x) => !x.costKnown).reduce((t, x) => t + x.sales, 0n);
      const json = {
        from,
        to,
        totals: {
          invoices: inv.n as number,
          sales: s(BigInt(inv.net) - totalCredits),
          creditNotes: s(totalCredits),
          cost: s(totalCost),
          grossProfit: s(totalProfit),
          salesWithoutCost: s(uncosted),
        },
        best: items
          .slice(0, 10)
          .map((x) => ({ ...x, sales: s(x.sales), cost: s(x.cost), profit: s(x.profit) })),
        worst: [...items]
          .reverse()
          .slice(0, Math.min(10, Math.max(items.length - 10, items.length > 1 ? 1 : 0)))
          .map((x) => ({ ...x, sales: s(x.sales), cost: s(x.cost), profit: s(x.profit) })),
      };
      const doc: TableDoc = {
        company: co.name,
        title: 'Sales analytics',
        subtitle: `${from} to ${to}. Amounts in naira, VAT excluded`,
        slug: `sales-analytics-${from}-to-${to}`,
        columns: [
          { key: 'item', label: 'Item', weight: 5 },
          { key: 'qty', label: 'Quantity sold', weight: 2 },
          { key: 'sales', label: 'Sales', kind: 'money', weight: 3 },
          { key: 'cost', label: 'Cost', kind: 'money', weight: 3 },
          { key: 'profit', label: 'Profit', kind: 'money', weight: 3 },
        ],
        rows: [
          ...items.map((x) => ({
            cells: {
              item: x.item,
              qty: milli(x.quantityMilli),
              sales: x.sales,
              cost: x.costKnown ? x.cost : null,
              profit: x.costKnown ? x.profit : null,
            },
          })),
          {
            style: 'total' as const,
            cells: {
              item: `Total (${inv.n} invoices, less credit notes)`,
              sales: BigInt(inv.net) - totalCredits,
              cost: totalCost,
              profit: totalProfit,
            },
          },
        ],
        notes: [
          'Items are ordered from best selling (by quantity) to worst. Profit is sales minus the item cost price saved when the sale was written. Items without a cost price show no cost or profit. Credit notes are taken off sales and profit.',
        ],
      };
      return { json, doc };
    });
  }

  // ------------------------------------------------------- sales by sales person

  async salesByPerson(tenantId: string, q: { from?: string; to?: string }) {
    return this.db.forTenant(tenantId, async (tx) => {
      const co = await this.company(tx);
      const to = q.to ?? this.today();
      const from = q.from ?? fiscalYearStart(to, co.fyStart);
      this.checkRange(from, to);
      const inv = await tx.query(
        `SELECT i.id, i.number, i.issue_date::text AS date, i.net_total, i.total, i.contact_id, c.name AS contact_name,
                i.sales_person_id, u.name AS person,
                i.total - COALESCE((SELECT SUM(a.amount) FROM allocations a WHERE a.invoice_id = i.id), 0) AS outstanding
           FROM sales_invoices i
           JOIN contacts c ON c.id = i.contact_id
           LEFT JOIN users u ON u.id = i.sales_person_id
          WHERE i.status = 'issued' AND i.issue_date BETWEEN $1::date AND $2::date
          ORDER BY i.issue_date DESC, i.number DESC`,
        [from, to],
      );
      const rec = await tx.query(
        `SELECT r.sales_person_id, u.name AS person, COUNT(*)::int AS n, SUM(r.amount) AS amount
           FROM receipts r LEFT JOIN users u ON u.id = r.sales_person_id
          WHERE r.received_date BETWEEN $1::date AND $2::date
          GROUP BY r.sales_person_id, u.name`,
        [from, to],
      );
      type Row = {
        id: string | null;
        name: string;
        invoices: number;
        sales: bigint;
        outstanding: bigint;
        collected: bigint;
        receipts: number;
        recent: Array<Record<string, string>>;
      };
      const rows = new Map<string, Row>();
      const row = (id: string | null, name: string | null): Row => {
        const k = id ?? '';
        let r = rows.get(k);
        if (!r)
          rows.set(
            k,
            (r = {
              id,
              name: id ? (name ?? 'Former team member') : 'Not assigned',
              invoices: 0,
              sales: 0n,
              outstanding: 0n,
              collected: 0n,
              receipts: 0,
              recent: [],
            }),
          );
        return r;
      };
      for (const x of inv.rows) {
        const r = row(x.sales_person_id, x.person);
        r.invoices += 1;
        r.sales += BigInt(x.net_total);
        const o = BigInt(x.outstanding);
        if (o > 0n) r.outstanding += o;
        if (r.recent.length < 50)
          r.recent.push({
            id: x.id,
            number: x.number,
            date: x.date,
            contactId: x.contact_id,
            contactName: x.contact_name,
            net: String(x.net_total),
            outstanding: (o > 0n ? o : 0n).toString(),
          });
      }
      for (const x of rec.rows) {
        const r = row(x.sales_person_id, x.person);
        r.collected += BigInt(x.amount);
        r.receipts += x.n as number;
      }
      // the named people first, biggest sellers on top; the unassigned last
      const list = [...rows.values()].sort((p, q2) =>
        !p.id !== !q2.id
          ? p.id
            ? -1
            : 1
          : q2.sales > p.sales
            ? 1
            : q2.sales < p.sales
              ? -1
              : p.name.localeCompare(q2.name),
      );
      const sum = (f: (r: Row) => bigint) => list.reduce((t, r) => t + f(r), 0n);
      const json = {
        from,
        to,
        people: list.map((r) => ({
          salesPersonId: r.id,
          name: r.name,
          invoices: r.invoices,
          sales: s(r.sales),
          outstanding: s(r.outstanding),
          receipts: r.receipts,
          collected: s(r.collected),
          recentInvoices: r.recent,
        })),
        totals: {
          invoices: list.reduce((t, r) => t + r.invoices, 0),
          sales: s(sum((r) => r.sales)),
          outstanding: s(sum((r) => r.outstanding)),
          collected: s(sum((r) => r.collected)),
        },
      };
      const doc: TableDoc = {
        company: co.name,
        title: 'Sales by sales person',
        subtitle: `${from} to ${to}. Sales exclude VAT; collected is money received`,
        slug: `sales-by-sales-person-${from}-to-${to}`,
        columns: [
          { key: 'name', label: 'Sales person', weight: 4 },
          { key: 'invoices', label: 'Invoices', weight: 1.5 },
          { key: 'sales', label: 'Sales', kind: 'money', weight: 3 },
          { key: 'collected', label: 'Collected', kind: 'money', weight: 3 },
          { key: 'outstanding', label: 'Still owed', kind: 'money', weight: 3 },
        ],
        rows: [
          ...list.map((r, i) => ({
            cells: {
              // ranked by sales; the unassigned row has no rank
              name: r.id ? `${i + 1}. ${r.name}` : r.name,
              invoices: String(r.invoices),
              sales: r.sales,
              collected: r.collected,
              outstanding: r.outstanding,
            },
          })),
          {
            style: 'total' as const,
            cells: {
              name: 'Total',
              invoices: String(json.totals.invoices),
              sales: sum((r) => r.sales),
              collected: sum((r) => r.collected),
              outstanding: sum((r) => r.outstanding),
            },
          },
        ],
        notes: [
          'Sales are invoices issued in the period, credited to the sales person named on the invoice. Collected is receipts in the period that name the sales person. Still owed is what remains unpaid on their invoices from the period.',
        ],
      };
      return { json, doc };
    });
  }

  // ----------------------------------------------------------- general ledger
  async generalLedger(tenantId: string, accountId: string, q: { from?: string; to?: string }) {
    return this.db.forTenant(tenantId, async (tx) => {
      const co = await this.company(tx);
      const a = (
        await tx.query(`SELECT id, code, name, type FROM accounts WHERE id=$1`, [accountId])
      ).rows[0];
      if (!a) throw fail('ACCOUNT_NOT_FOUND', 404, 'Account not found');
      const to = q.to ?? this.today();
      const from = q.from ?? fiscalYearStart(to, co.fyStart);
      this.checkRange(from, to);
      const open = (
        await tx.query(
          `SELECT COALESCE(SUM(jl.debit),0) AS d, COALESCE(SUM(jl.credit),0) AS c FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE jl.account_id=$1 AND je.entry_date < $2::date`,
          [accountId, from],
        )
      ).rows[0];
      const sign = a.type === 'asset' || a.type === 'expense' ? 1n : -1n;
      const opening = sign * (BigInt(open.d) - BigInt(open.c));
      const r = await tx.query(
        `SELECT je.id AS entry_id, je.source_id, je.entry_date::text AS date, je.entry_no, je.source_type, COALESCE(jl.memo, je.memo) AS memo, jl.debit, jl.credit FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE jl.account_id=$1 AND je.entry_date BETWEEN $2::date AND $3::date ORDER BY je.entry_date, je.entry_no, jl.line_no`,
        [accountId, from, to],
      );
      const moves = r.rows.map((x) => ({ debit: BigInt(x.debit), credit: BigInt(x.credit) }));
      const run = runningLedger(a.type, opening, moves);
      const json = {
        account: { id: a.id, code: a.code, name: a.name, type: a.type },
        from,
        to,
        openingBalance: s(opening),
        closingBalance: s(run.closing),
        rows: r.rows.map((x, i) => ({
          entryId: x.entry_id as string,
          sourceId: (x.source_id as string | null) ?? null,
          date: x.date,
          entryNo: Number(x.entry_no),
          type: x.source_type,
          memo: x.memo,
          debit: s(moves[i]!.debit),
          credit: s(moves[i]!.credit),
          balance: s(run.balances[i]!),
        })),
      };
      const doc: TableDoc = {
        company: co.name,
        title: `General ledger: ${a.code} ${a.name}`,
        subtitle: `${from} to ${to}. Amounts in naira`,
        slug: `ledger-${a.code}-${from}-to-${to}`,
        columns: [
          { key: 'date', label: 'Date', weight: 2 },
          { key: 'no', label: 'Entry', weight: 1 },
          { key: 'type', label: 'Type', weight: 2 },
          { key: 'memo', label: 'Memo', weight: 5 },
          { key: 'debit', label: 'Debit', kind: 'money', weight: 2 },
          { key: 'credit', label: 'Credit', kind: 'money', weight: 2 },
          { key: 'balance', label: 'Balance', kind: 'money', weight: 2 },
        ],
        rows: [
          { style: 'muted', cells: { memo: 'Opening balance', balance: money(opening) } },
          ...json.rows.map((x) => ({
            cells: {
              date: x.date,
              no: x.entryNo,
              type: x.type,
              memo: x.memo,
              debit: BigInt(x.debit),
              credit: BigInt(x.credit),
              balance: BigInt(x.balance),
            },
          })),
          {
            style: 'total' as const,
            cells: { memo: 'Closing balance', balance: money(run.closing) },
          },
        ],
      };
      return { json, doc };
    });
  }

  // --------------------------------------------------------------- cash flow
  async cashFlow(tenantId: string, q: { from?: string; to?: string }) {
    return this.db.forTenant(tenantId, async (tx) => {
      const co = await this.company(tx);
      const to = q.to ?? this.today();
      const from = q.from ?? fiscalYearStart(to, co.fyStart);
      this.checkRange(from, to);
      const r = await tx.query(
        `SELECT a.id, a.code, a.name, a.type, a.subtype,
                COALESCE(SUM(jl.debit - jl.credit) FILTER (WHERE je.entry_date < $1::date), 0) AS open_net,
                COALESCE(SUM(jl.debit - jl.credit) FILTER (WHERE je.entry_date <= $2::date), 0) AS close_net
           FROM accounts a LEFT JOIN journal_lines jl ON jl.account_id = a.id LEFT JOIN journal_entries je ON je.id = jl.entry_id
          GROUP BY a.id ORDER BY a.code`,
        [from, to],
      );
      const accum = (
        await tx.query(`SELECT account_id FROM account_mappings WHERE key = 'ACCUM_DEPRECIATION'`)
      ).rows.map((x) => x.account_id as string);
      const f = cashFlow(
        r.rows.map((x) => ({
          id: x.id,
          code: x.code,
          name: x.name,
          type: x.type,
          subtype: x.subtype,
          open: BigInt(x.open_net),
          close: BigInt(x.close_net),
        })),
        accum,
      );
      const lines = (xs: Array<{ id: string; code: string; name: string; amount: bigint }>) =>
        xs.map((l) => ({ accountId: l.id, code: l.code, name: l.name, amount: s(l.amount) }));
      const json = {
        from,
        to,
        openingCash: s(f.openingCash),
        closingCash: s(f.closingCash),
        netChange: s(f.netChange),
        reconciles: f.reconciles,
        operating: {
          netProfit: s(f.netProfit),
          depreciation: {
            lines: lines(f.operating.depreciation.lines),
            total: s(f.operating.depreciation.total),
          },
          workingCapital: {
            lines: lines(f.operating.workingCapital.lines),
            total: s(f.operating.workingCapital.total),
          },
          total: s(f.operating.total),
        },
        investing: { lines: lines(f.investing.lines), total: s(f.investing.total) },
        financing: { lines: lines(f.financing.lines), total: s(f.financing.total) },
        cashAccounts: f.cashAccounts.map((c) => ({
          accountId: c.id,
          code: c.code,
          name: c.name,
          opening: s(c.opening),
          closing: s(c.closing),
        })),
      };
      const row = (l: { code: string; name: string; amount: bigint }) => ({
        cells: { name: `${l.code} ${l.name}`, amount: money(l.amount) },
      });
      const doc: TableDoc = {
        company: co.name,
        title: 'Cash flow statement',
        subtitle: `${from} to ${to}. Worked from the books, whatever the accounting method. Amounts in naira`,
        slug: `cash-flow-${from}-to-${to}`,
        columns: [
          { key: 'name', label: 'Activity', weight: 8 },
          { key: 'amount', label: 'Amount', kind: 'money', weight: 3 },
        ],
        rows: [
          { style: 'heading', cells: { name: 'Operating activities' } },
          { cells: { name: 'Net profit', amount: money(f.netProfit) } },
          ...f.operating.depreciation.lines.map((l) => ({
            cells: { name: `Add back: depreciation (${l.name})`, amount: money(l.amount) },
          })),
          ...f.operating.workingCapital.lines.map(row),
          {
            style: 'subtotal',
            cells: { name: 'Cash from operating activities', amount: money(f.operating.total) },
          },
          { style: 'heading', cells: { name: 'Investing activities' } },
          ...f.investing.lines.map(row),
          {
            style: 'subtotal',
            cells: { name: 'Cash from investing activities', amount: money(f.investing.total) },
          },
          { style: 'heading', cells: { name: 'Financing activities' } },
          ...f.financing.lines.map(row),
          {
            style: 'subtotal',
            cells: { name: 'Cash from financing activities', amount: money(f.financing.total) },
          },
          { style: 'subtotal', cells: { name: 'Net change in cash', amount: money(f.netChange) } },
          { style: 'muted', cells: { name: 'Cash at the start', amount: money(f.openingCash) } },
          { style: 'total', cells: { name: 'Cash at the end', amount: money(f.closingCash) } },
        ],
        notes: f.reconciles
          ? []
          : ['The sections do not add up to the change in cash. Please contact support.'],
      };
      return { json, doc };
    });
  }

  // ------------------------------------------------ general ledger, every account

  async generalLedgerAll(tenantId: string, q: { from?: string; to?: string }) {
    const CAP = 5000;
    return this.db.forTenant(tenantId, async (tx) => {
      const co = await this.company(tx);
      const to = q.to ?? this.today();
      const from = q.from ?? fiscalYearStart(to, co.fyStart);
      this.checkRange(from, to);
      const accts = (await tx.query(`SELECT id, code, name, type FROM accounts ORDER BY code`))
        .rows;
      const open = new Map<string, bigint>(
        (
          await tx.query(
            `SELECT jl.account_id, SUM(jl.debit - jl.credit) AS n FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE je.entry_date < $1::date GROUP BY jl.account_id`,
            [from],
          )
        ).rows.map((x) => [x.account_id as string, BigInt(x.n)]),
      );
      const lines = await tx.query(
        `SELECT jl.account_id, je.id AS entry_id, je.source_id, je.entry_date::text AS date, je.entry_no, je.source_type, COALESCE(jl.memo, je.memo) AS memo, jl.debit, jl.credit
           FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id JOIN accounts a ON a.id = jl.account_id
          WHERE je.entry_date BETWEEN $1::date AND $2::date ORDER BY a.code, je.entry_date, je.entry_no, jl.line_no LIMIT $3`,
        [from, to, CAP + 1],
      );
      const truncated = lines.rows.length > CAP;
      const by = new Map<string, typeof lines.rows>();
      for (const x of lines.rows.slice(0, CAP))
        by.set(x.account_id, [...(by.get(x.account_id) ?? []), x]);
      const sections = accts
        .map((a) => {
          const sign = a.type === 'asset' || a.type === 'expense' ? 1n : -1n;
          const opening = sign * (open.get(a.id) ?? 0n);
          const moves = by.get(a.id) ?? [];
          const mv = moves.map((x) => ({ debit: BigInt(x.debit), credit: BigInt(x.credit) }));
          const run = runningLedger(a.type, opening, mv);
          return {
            account: {
              id: a.id as string,
              code: a.code as string,
              name: a.name as string,
              type: a.type as string,
            },
            opening,
            closing: run.closing,
            totalDebit: mv.reduce((t, m) => t + m.debit, 0n),
            totalCredit: mv.reduce((t, m) => t + m.credit, 0n),
            rows: moves.map((x, i) => ({
              entryId: x.entry_id as string,
              sourceId: (x.source_id as string | null) ?? null,
              date: x.date as string,
              entryNo: Number(x.entry_no),
              type: x.source_type as string,
              memo: (x.memo as string | null) ?? '',
              debit: mv[i]!.debit,
              credit: mv[i]!.credit,
              balance: run.balances[i]!,
            })),
          };
        })
        .filter((x) => x.rows.length > 0 || x.opening !== 0n);
      const json = {
        from,
        to,
        truncated,
        accounts: sections.map((x) => ({
          ...x.account,
          openingBalance: s(x.opening),
          closingBalance: s(x.closing),
          totalDebit: s(x.totalDebit),
          totalCredit: s(x.totalCredit),
          rows: x.rows.map((r) => ({
            ...r,
            debit: s(r.debit),
            credit: s(r.credit),
            balance: s(r.balance),
          })),
        })),
      };
      const doc: TableDoc = {
        company: co.name,
        title: 'General ledger',
        subtitle: `${from} to ${to}. Every account with a balance or a movement. Amounts in naira`,
        slug: `general-ledger-${from}-to-${to}`,
        columns: [
          { key: 'date', label: 'Date', weight: 2 },
          { key: 'no', label: 'Entry', weight: 1 },
          { key: 'type', label: 'Type', weight: 2 },
          { key: 'memo', label: 'Memo', weight: 5 },
          { key: 'debit', label: 'Debit', kind: 'money', weight: 2 },
          { key: 'credit', label: 'Credit', kind: 'money', weight: 2 },
          { key: 'balance', label: 'Balance', kind: 'money', weight: 2 },
        ],
        rows: sections.flatMap((x) => [
          { style: 'heading' as const, cells: { date: `${x.account.code} ${x.account.name}` } },
          {
            style: 'muted' as const,
            cells: { memo: 'Balance brought forward', balance: money(x.opening) },
          },
          ...x.rows.map((r) => ({
            cells: {
              date: r.date,
              no: r.entryNo,
              type: r.type,
              memo: r.memo,
              debit: r.debit,
              credit: r.credit,
              balance: r.balance,
            },
          })),
          {
            style: 'subtotal' as const,
            cells: {
              memo: 'Closing balance',
              debit: money(x.totalDebit),
              credit: money(x.totalCredit),
              balance: money(x.closing),
            },
          },
        ]),
        notes: truncated
          ? [`Only the first ${CAP} entries are shown. Choose a shorter period, or one account.`]
          : [],
      };
      return { json, doc };
    });
  }

  async ledgerAccounts(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => ({
      accounts: (
        await tx.query(`SELECT id, code, name, type FROM accounts ORDER BY code`)
      ).rows.map((x) => ({
        id: x.id as string,
        code: x.code as string,
        name: x.name as string,
        type: x.type as string,
      })),
    }));
  }

  companyName(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => (await this.company(tx)).name);
  }
}
