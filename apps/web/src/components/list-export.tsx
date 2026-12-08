'use client';
import { Icon, useToast } from '@barakah/ui';
import { useRef, useState } from 'react';
import { templateCsv } from '@/components/csv-template';
import { api } from '@/lib/api';
import { lagosToday } from '@/lib/invoice-form';
import { useSession } from '@/lib/session';
import { buildXlsx } from '@/lib/xlsx';

type Row = Record<string, any>;
interface Column {
  title: string;
  value: (r: Row) => string | number | boolean | null | undefined;
}
interface Preset {
  path: string;
  key: string;
  permission: string;
  fileName: string;
  columns: Column[];
}

const naira = (k: unknown) => {
  if (k === null || k === undefined || k === '') return '';
  const v = BigInt(String(k));
  const neg = v < 0n;
  const a = neg ? -v : v;
  return `${neg ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
};
const milli = (m: unknown) => {
  if (m === null || m === undefined || m === '') return '';
  const v = BigInt(String(m));
  const f = (v < 0n ? -v : v) % 1000n;
  return `${v / 1000n}${f ? `.${String(f).padStart(3, '0').replace(/0+$/, '')}` : ''}`;
};
const pct = (bp: unknown) => (typeof bp === 'number' ? String(bp / 100) : '');

export const EXPORTS = {
  invoices: {
    path: '/accounting/invoices',
    key: 'invoices',
    permission: 'accounting:invoice:export',
    fileName: 'invoices',
    columns: [
      { title: 'Invoice No', value: (r) => r.number ?? 'DRAFT' },
      { title: 'Customer', value: (r) => r.contact?.name },
      { title: 'Invoice Date', value: (r) => r.issueDate },
      { title: 'Due Date', value: (r) => r.dueDate },
      { title: 'Status', value: (r) => r.status },
      { title: 'Total', value: (r) => naira(r.total) },
      { title: 'Outstanding', value: (r) => naira(r.outstanding) },
    ],
  },
  receipts: {
    path: '/accounting/receipts',
    key: 'receipts',
    permission: 'accounting:payment:export',
    fileName: 'receipts',
    columns: [
      { title: 'Receipt No', value: (r) => r.number },
      { title: 'Customer', value: (r) => r.contact?.name },
      { title: 'Date', value: (r) => r.date },
      { title: 'Method', value: (r) => r.method },
      { title: 'Bank', value: (r) => r.bank },
      { title: 'Amount', value: (r) => naira(r.amount) },
      { title: 'Not applied', value: (r) => naira(r.unallocated) },
    ],
  },
  waybills: {
    path: '/accounting/waybills',
    key: 'waybills',
    permission: 'accounting:waybill:export',
    fileName: 'waybills',
    columns: [
      { title: 'Waybill No', value: (r) => r.number ?? 'DRAFT' },
      { title: 'Customer', value: (r) => r.contact?.name },
      { title: 'Invoice', value: (r) => r.invoice?.number },
      { title: 'Dispatched', value: (r) => r.dispatchDate },
      { title: 'Status', value: (r) => r.status },
    ],
  },
  bills: {
    path: '/accounting/bills',
    key: 'bills',
    permission: 'accounting:bill:export',
    fileName: 'bills',
    columns: [
      { title: 'Bill No', value: (r) => r.number ?? 'DRAFT' },
      { title: 'Supplier', value: (r) => r.contact?.name },
      { title: 'Supplier Ref', value: (r) => r.supplierRef },
      { title: 'Bill Date', value: (r) => r.billDate },
      { title: 'Due Date', value: (r) => r.dueDate },
      { title: 'Status', value: (r) => r.status },
      { title: 'Total', value: (r) => naira(r.total) },
      { title: 'Outstanding', value: (r) => naira(r.outstanding) },
    ],
  },
  supplierPayments: {
    path: '/accounting/supplier-payments',
    key: 'payments',
    permission: 'accounting:payment:export',
    fileName: 'supplier-payments',
    columns: [
      { title: 'Payment No', value: (r) => r.number ?? 'DRAFT' },
      { title: 'Supplier', value: (r) => r.contact?.name },
      { title: 'Date', value: (r) => r.date },
      { title: 'Method', value: (r) => r.method },
      { title: 'Bank', value: (r) => r.bank },
      { title: 'Status', value: (r) => r.status },
      { title: 'Amount', value: (r) => naira(r.amount) },
    ],
  },
  expenses: {
    path: '/accounting/expenses',
    key: 'expenses',
    permission: 'accounting:expense:export',
    fileName: 'expenses',
    columns: [
      { title: 'Expense No', value: (r) => r.number },
      { title: 'Date', value: (r) => r.date },
      { title: 'Description', value: (r) => r.description },
      {
        title: 'Category',
        value: (r) => (r.category ? `${r.category.code} ${r.category.name}` : ''),
      },
      { title: 'Merchant', value: (r) => r.merchant },
      { title: 'Claimant', value: (r) => r.claimant?.name },
      { title: 'Paid By', value: (r) => r.paidBy },
      { title: 'Method', value: (r) => r.method },
      { title: 'State', value: (r) => r.state },
      { title: 'Amount', value: (r) => naira(r.amount) },
    ],
  },
  requisitions: {
    path: '/accounting/requisitions',
    key: 'requisitions',
    permission: 'accounting:requisition:export',
    fileName: 'requisitions',
    columns: [
      { title: 'Requisition No', value: (r) => r.number },
      { title: 'Title', value: (r) => r.title },
      { title: 'Purpose', value: (r) => r.purpose },
      { title: 'Requested By', value: (r) => r.requester?.name },
      { title: 'Payee', value: (r) => r.payee?.name },
      { title: 'Needed By', value: (r) => r.neededBy },
      { title: 'State', value: (r) => r.state },
      { title: 'Amount', value: (r) => naira(r.amount) },
      { title: 'Paid At', value: (r) => (r.paidAt ? String(r.paidAt).slice(0, 10) : '') },
    ],
  },
  journalEntries: {
    path: '/accounting/journal-entries',
    key: 'entries',
    permission: 'accounting:journal:export',
    fileName: 'journal-entries',
    columns: [
      { title: 'Entry No', value: (r) => r.number },
      { title: 'Date', value: (r) => r.date },
      { title: 'Source', value: (r) => r.source },
      { title: 'Memo', value: (r) => r.memo },
      { title: 'Reversal', value: (r) => (r.reversal ? 'Yes' : '') },
      { title: 'Total', value: (r) => naira(r.total) },
    ],
  },
  items: {
    path: '/accounting/items',
    key: 'items',
    permission: 'accounting:item:export',
    fileName: 'items',
    columns: [
      { title: 'Name', value: (r) => r.name },
      { title: 'SKU', value: (r) => r.sku },
      { title: 'Unit', value: (r) => r.unit },
      { title: 'Sales Price', value: (r) => naira(r.unitPrice) },
      { title: 'Cost Price', value: (r) => naira(r.costPrice) },
      { title: 'VAT Rate', value: (r) => pct(r.taxRateBp) },
      { title: 'Description', value: (r) => r.description },
      { title: 'In stock', value: (r) => milli(r.stockMilli) },
      { title: 'Active', value: (r) => (r.isActive ? 'Yes' : 'No') },
    ],
  },
  customers: {
    path: '/accounting/contacts',
    key: 'contacts',
    permission: 'accounting:contact:export',
    fileName: 'customers',
    columns: [
      { title: 'Name', value: (r) => r.name },
      { title: 'Contact person', value: (r) => r.contactPerson },
      { title: 'Phone', value: (r) => r.phone },
      { title: 'Email', value: (r) => r.email },
      { title: 'Address', value: (r) => r.address },
      { title: 'Tax ID', value: (r) => r.taxId },
      { title: 'Category', value: (r) => r.category },
      { title: 'Payment terms', value: (r) => r.paymentTermsDays },
      { title: 'Owes you', value: (r) => naira(r.receivable) },
      { title: 'Unused credit', value: (r) => naira(r.unusedCredit) },
      { title: 'Active', value: (r) => (r.isActive ? 'Yes' : 'No') },
    ],
  },
  suppliers: {
    path: '/accounting/contacts',
    key: 'contacts',
    permission: 'accounting:contact:export',
    fileName: 'suppliers',
    columns: [
      { title: 'Name', value: (r) => r.name },
      { title: 'Contact person', value: (r) => r.contactPerson },
      { title: 'Phone', value: (r) => r.phone },
      { title: 'Email', value: (r) => r.email },
      { title: 'Address', value: (r) => r.address },
      { title: 'Tax ID', value: (r) => r.taxId },
      { title: 'Category', value: (r) => r.category },
      { title: 'Payment terms', value: (r) => r.paymentTermsDays },
      { title: 'You owe', value: (r) => naira(r.payable) },
      { title: 'Prepaid', value: (r) => naira(r.prepaid) },
      { title: 'Active', value: (r) => (r.isActive ? 'Yes' : 'No') },
    ],
  },
  inventoryItems: {
    path: '/inventory/items',
    key: 'items',
    permission: 'inventory:item:export',
    fileName: 'inventory-items',
    columns: [
      { title: 'Name', value: (r) => r.name },
      { title: 'SKU', value: (r) => r.sku },
      { title: 'Type', value: (r) => r.itemType },
      { title: 'Group', value: (r) => r.groupName },
      { title: 'Unit', value: (r) => r.uomSymbol ?? r.unit },
      { title: 'Sales Price', value: (r) => naira(r.unitPrice) },
      { title: 'Cost Price', value: (r) => naira(r.costPrice) },
      { title: 'Reorder Level', value: (r) => milli(r.reorderLevelMilli) },
      { title: 'Opening Stock', value: (r) => milli(r.stockMilli) },
      { title: 'VAT Rate', value: (r) => pct(r.taxRateBp) },
      { title: 'Average Cost', value: (r) => naira(r.avgCost) },
      { title: 'Stock Value', value: (r) => naira(r.totalValue) },
      { title: 'Description', value: (r) => r.description },
    ],
  },
  stockEntries: {
    path: '/inventory/stock-entries',
    key: 'entries',
    permission: 'inventory:stock_entry:export',
    fileName: 'stock-entries',
    columns: [
      { title: 'Entry No', value: (r) => r.number },
      { title: 'Date', value: (r) => r.entryDate },
      { title: 'Kind', value: (r) => r.kind },
      { title: 'Warehouse', value: (r) => r.warehouseName },
      { title: 'To Warehouse', value: (r) => r.toWarehouseName },
      { title: 'Lines', value: (r) => r.lineCount },
      { title: 'Value', value: (r) => naira(r.totalValue) },
      { title: 'Reference', value: (r) => r.reference },
      { title: 'Note', value: (r) => r.note },
      { title: 'By', value: (r) => r.createdByName },
    ],
  },
  projects: {
    path: '/projects',
    key: 'projects',
    permission: 'projects:project:export',
    fileName: 'projects',
    columns: [
      { title: 'Code', value: (r) => r.code },
      { title: 'Name', value: (r) => r.name },
      { title: 'Client', value: (r) => r.clientName },
      { title: 'Manager', value: (r) => r.managerName },
      { title: 'Branch', value: (r) => r.branchName },
      { title: 'Start', value: (r) => r.startDate },
      { title: 'End', value: (r) => r.endDate },
      { title: 'Status', value: (r) => r.status },
      { title: 'Budget', value: (r) => naira(r.budget) },
      { title: 'Revenue', value: (r) => naira(r.revenue) },
      { title: 'Cost', value: (r) => naira(r.cost) },
      { title: 'Profit', value: (r) => naira(r.profit) },
      { title: 'Progress %', value: (r) => r.progressPct },
    ],
  },
  assets: {
    path: '/assets',
    key: 'assets',
    permission: 'assets:asset:export',
    fileName: 'fixed-assets',
    columns: [
      { title: 'Tag Code', value: (r) => r.tagCode },
      { title: 'Code', value: (r) => r.code },
      { title: 'Name', value: (r) => r.name },
      { title: 'Category', value: (r) => r.categoryName },
      { title: 'Purchase Date', value: (r) => r.purchaseDate },
      { title: 'Purchase Cost', value: (r) => naira(r.purchaseCost) },
      { title: 'Residual Value', value: (r) => naira(r.residualValue) },
      { title: 'Useful Life (months)', value: (r) => r.usefulLifeMonths },
      { title: 'Method', value: (r) => r.depreciationMethod },
      { title: 'Accumulated Depreciation', value: (r) => naira(r.accumulatedDepreciation) },
      { title: 'Net Book Value', value: (r) => naira(r.netBookValue) },
      { title: 'Supplier', value: (r) => r.supplierName },
      { title: 'Branch', value: (r) => r.branchName },
      { title: 'Location', value: (r) => r.location },
      { title: 'Custodian', value: (r) => r.custodianName },
      { title: 'Serial Number', value: (r) => r.serialNumber },
      { title: 'Status', value: (r) => r.status },
    ],
  },
  applicants: {
    path: '/hr/recruitment/applications',
    key: 'applications',
    permission: 'hr:recruitment:export',
    fileName: 'applicants',
    columns: [
      { title: 'Name', value: (r) => r.fullName },
      { title: 'Email', value: (r) => r.email },
      { title: 'Phone', value: (r) => r.phone },
      { title: 'Job', value: (r) => r.jobTitle },
      { title: 'Applied', value: (r) => String(r.submittedAt ?? '').slice(0, 10) },
      { title: 'Stage', value: (r) => r.status },
      { title: 'Rating', value: (r) => r.rating },
    ],
  },
} satisfies Record<string, Preset>;

const PAGE = 200;
const MAX_ROWS = 20_000;

/**
 * Downloads every row of a list, in the filters on screen, as CSV or as an Excel workbook. The two are the same
 * rows and columns; Excel keeps amounts as numbers.
 */
export function ExportCsv({
  preset,
  query = {},
  label = 'Export',
}: {
  preset: keyof typeof EXPORTS;
  query?: Record<string, string | number | undefined>;
  label?: string;
}) {
  const p: Preset = EXPORTS[preset];
  const { can } = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);
  if (!can(p.permission)) return null;
  const run = async (format: 'csv' | 'xlsx') => {
    if (menu.current) menu.current.open = false;
    setBusy(true);
    try {
      const rows: Row[] = [];
      const clean = Object.fromEntries(
        Object.entries(query).filter(([, v]) => v !== '' && v !== undefined && v !== null),
      );
      for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
        const res = await api<Record<string, unknown>>(p.path, {
          query: { ...clean, limit: PAGE, offset },
        });
        const page = (res[p.key] as Row[] | undefined) ?? [];
        rows.push(...page);
        if (page.length < PAGE) break;
      }
      const header = p.columns.map((c) => c.title);
      const body = rows.map((r) => p.columns.map((c) => String(c.value(r) ?? '')));
      const blob =
        format === 'xlsx'
          ? buildXlsx(p.fileName.replace(/-/g, ' '), header, body)
          : new Blob(
              [
                templateCsv(
                  header.map((title) => ({ title })),
                  body,
                ),
              ],
              { type: 'text/csv;charset=utf-8' },
            );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${p.fileName}-${lagosToday()}.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast(`${rows.length} row${rows.length === 1 ? '' : 's'} exported`);
    } catch (e) {
      toast((e as Error).message || 'The export failed. Try again.', 'danger');
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="export-menu" ref={menu}>
      <summary className="btn btn-secondary" aria-busy={busy || undefined}>
        <Icon name="download" size="sm" /> {busy ? 'Exporting…' : label}
      </summary>
      <div className="export-menu-list" role="menu">
        <button type="button" role="menuitem" disabled={busy} onClick={() => void run('xlsx')}>
          Excel (.xlsx)
        </button>
        <button type="button" role="menuitem" disabled={busy} onClick={() => void run('csv')}>
          CSV (.csv)
        </button>
      </div>
    </details>
  );
}

/**
 * Export for a list the page has already loaded in full (no paging): the same CSV / Excel choice, from the rows on
 * screen.
 */
export function ExportRows<T>({
  fileName,
  columns,
  rows,
  permission,
  label = 'Export',
}: {
  fileName: string;
  columns: Array<{ title: string; value: (r: T) => string | number | boolean | null | undefined }>;
  rows: T[] | undefined;
  /** shown only to people with this permission; leave out to follow the page's own access */
  permission?: string;
  label?: string;
}) {
  const { can } = useSession();
  const toast = useToast();
  const menu = useRef<HTMLDetailsElement>(null);
  if (permission && !can(permission)) return null;
  const run = (format: 'csv' | 'xlsx') => {
    if (menu.current) menu.current.open = false;
    const list = rows ?? [];
    const header = columns.map((c) => c.title);
    const body = list.map((r) => columns.map((c) => String(c.value(r) ?? '')));
    const blob =
      format === 'xlsx'
        ? buildXlsx(fileName.replace(/-/g, ' '), header, body)
        : new Blob(
            [
              templateCsv(
                header.map((title) => ({ title })),
                body,
              ),
            ],
            {
              type: 'text/csv;charset=utf-8',
            },
          );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileName}-${lagosToday()}.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`${list.length} row${list.length === 1 ? '' : 's'} exported`);
  };
  return (
    <details className="export-menu" ref={menu}>
      <summary className="btn btn-secondary">
        <Icon name="download" size="sm" /> {label}
      </summary>
      <div className="export-menu-list" role="menu">
        <button type="button" role="menuitem" disabled={!rows} onClick={() => run('xlsx')}>
          Excel (.xlsx)
        </button>
        <button type="button" role="menuitem" disabled={!rows} onClick={() => run('csv')}>
          CSV (.csv)
        </button>
      </div>
    </details>
  );
}

/** Kobo as plain naira for a spreadsheet: 123456 becomes 1234.56 */
export const nairaCell = naira;
/** Thousandths as a plain quantity: 2500 becomes 2.5 */
export const qtyCell = milli;
