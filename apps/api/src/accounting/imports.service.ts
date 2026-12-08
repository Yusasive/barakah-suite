import { Inject, Injectable } from '@nestjs/common';
import { DomainError } from '../common/domain-error.js';
import { DbService, type Tx } from '../db/db.service.js';
import {
  day,
  groupBy,
  IMPORT_MAX_DOCUMENTS,
  money,
  percent,
  quantity,
  readTable,
  type RowProblem,
  yes,
  bad,
  empty,
  finish,
  type ImportResult,
} from './imports.logic.js';
export type { ImportResult } from './imports.logic.js';
import { ItemsService } from './items.service.js';
import { JournalsService } from './journals.service.js';
import { PurchasesService } from './purchases.service.js';
import { type Actor, SalesService } from './sales.service.js';

interface DocLine {
  ref: string;
  line: number;
  problems: string[];
  [k: string]: unknown;
}

@Injectable()
export class ImportsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(ItemsService) private readonly itemsSvc: ItemsService,
    @Inject(SalesService) private readonly sales: SalesService,
    @Inject(PurchasesService) private readonly purchases: PurchasesService,
    @Inject(JournalsService) private readonly journalsSvc: JournalsService,
  ) {}

  // -------------------------------------------------------------------------------------------- the price list

  async items(a: Actor, csv: string, commit: boolean): Promise<ImportResult> {
    let t;
    try {
      t = readTable(
        csv,
        {
          name: ['Name', 'Item', 'Item name', 'Product', 'Product name'],
          sku: ['SKU', 'Code', 'Item code', 'Barcode'],
          unit: ['Unit', 'UoM', 'Unit of measure'],
          price: ['Sales Price', 'Selling price', 'Price', 'Unit price', 'Rate'],
          cost: ['Cost Price', 'Cost', 'Purchase price', 'Buying price'],
          vat: ['VAT Rate', 'VAT', 'Tax', 'Tax rate'],
          description: ['Description', 'Details', 'Notes'],
          track: ['Track Stock', 'Stock item', 'Count stock'],
        },
        ['name', 'price'],
      );
    } catch (e) {
      throw bad(e);
    }
    const existing = await this.db.forTenant(
      a.tenantId,
      async (tx) =>
        new Set(
          (await tx.query(`SELECT lower(btrim(name)) AS n FROM items WHERE is_active`)).rows.map(
            (r) => r.n as string,
          ),
        ),
    );
    const out = empty();
    out.ignoredColumns = t.ignored;
    const seen = new Set<string>();
    const ok: Array<{ line: number; input: Parameters<ItemsService['create']>[2] }> = [];
    for (const r of t.rows) {
      const name = r.get('name');
      const problems: string[] = [];
      if (name.length < 2 || name.length > 200) problems.push('Name must be 2 to 200 characters');
      const price = money(r.get('price'), 'Sales price');
      const cost = money(r.get('cost'), 'Cost price');
      const vat = percent(r.get('vat'), 'VAT rate');
      for (const e of [price.error, cost.error, vat.error]) if (e) problems.push(e);
      if (!price.error && (price.kobo === null || price.kobo < 0n))
        problems.push('Sales price is required');
      const key = name.toLowerCase();
      if (problems.length) {
        out.rows.push({
          line: r.line,
          label: name,
          status: 'invalid',
          reason: problems.join('; '),
        });
        continue;
      }
      if (existing.has(key) || seen.has(key)) {
        out.rows.push({
          line: r.line,
          label: name,
          status: 'duplicate',
          reason: existing.has(key) ? 'Already on your price list' : 'Appears twice in the file',
        });
        continue;
      }
      seen.add(key);
      out.rows.push({ line: r.line, label: name, status: 'ok', reason: null });
      ok.push({
        line: r.line,
        input: {
          name,
          ...(r.get('sku') ? { sku: r.get('sku').slice(0, 60) } : {}),
          ...(r.get('unit') ? { unit: r.get('unit').slice(0, 30) } : {}),
          ...(r.get('description') ? { description: r.get('description').slice(0, 300) } : {}),
          unitPrice: price.kobo!.toString(),
          costPrice: cost.kobo !== null && cost.kobo >= 0n ? cost.kobo.toString() : null,
          taxRateBp: vat.bp,
          trackStock: yes(r.get('track')),
        },
      });
    }
    if (commit) {
      for (const x of ok) {
        try {
          const made = await this.itemsSvc.create(a.tenantId, a.userId, x.input);
          out.results.push({ ref: x.input.name, id: (made as { id: string }).id });
        } catch (e) {
          out.results.push({ ref: x.input.name, error: (e as Error).message });
        }
      }
      out.committed = true;
    }
    return finish(out);
  }

  // ------------------------------------------------------------------------------------------------- invoices

  async invoices(a: Actor, csv: string, commit: boolean, issue: boolean): Promise<ImportResult> {
    let t;
    try {
      t = readTable(
        csv,
        {
          ref: ['Invoice Ref', 'Invoice No', 'Invoice number', 'Reference', 'Ref'],
          customer: ['Customer', 'Customer name', 'Client'],
          date: ['Invoice Date', 'Date', 'Issue date'],
          due: ['Due Date', 'Due'],
          description: ['Description', 'Item', 'Details'],
          qty: ['Quantity', 'Qty'],
          price: ['Unit Price', 'Price', 'Rate', 'Amount'],
          discount: ['Discount %', 'Discount'],
          vat: ['VAT %', 'VAT', 'Tax'],
          notes: ['Notes', 'Memo'],
        },
        ['ref', 'customer', 'date', 'description', 'price'],
      );
    } catch (e) {
      throw bad(e);
    }
    const lookups = await this.db.forTenant(a.tenantId, async (tx) => ({
      customers: await byName(tx, `is_customer`),
      imported: new Set(
        (
          await tx.query(
            `SELECT lower(substring(notes FROM '^Imported \\(ref ([^)]*)\\)')) AS ref FROM sales_invoices
              WHERE notes LIKE 'Imported (ref %' AND status <> 'cancelled'`,
          )
        ).rows.map((r) => r.ref as string),
      ),
    }));
    const lines: DocLine[] = t.rows.map((r) => {
      const problems: string[] = [];
      const date = day(r.get('date'), 'Invoice date');
      const due = day(r.get('due'), 'Due date');
      const price = money(r.get('price'), 'Unit price');
      const q = quantity(r.get('qty'));
      const disc = percent(r.get('discount'), 'Discount');
      const vat = percent(r.get('vat'), 'VAT');
      for (const e of [date.error, due.error, price.error, q.error, disc.error, vat.error])
        if (e) problems.push(e);
      if (!r.get('ref')) problems.push('Invoice Ref is required');
      if (!r.get('description')) problems.push('Description is required');
      if (!price.error && (price.kobo === null || price.kobo < 0n))
        problems.push('Unit price is required');
      const cust = lookups.customers.get(r.get('customer').toLowerCase());
      if (!r.get('customer')) problems.push('Customer is required');
      else if (!cust)
        problems.push(
          `No active customer is called "${r.get('customer')}". Add or import them first`,
        );
      else if (cust === 'many')
        problems.push(`More than one customer is called "${r.get('customer')}"`);
      return {
        ref: r.get('ref'),
        line: r.line,
        problems,
        customer: typeof cust === 'string' && cust !== 'many' ? cust : null,
        customerName: r.get('customer'),
        date: date.date,
        due: due.date,
        notes: r.get('notes'),
        line_: {
          description: r.get('description').slice(0, 300),
          quantity: q.qty,
          unitPrice: (price.kobo ?? 0n).toString(),
          discountBp: disc.bp,
          taxRateBp: vat.bp,
        },
      };
    });
    const docs = groupBy(lines.filter((l) => l.ref));
    if (docs.length > IMPORT_MAX_DOCUMENTS)
      throw bad(
        new RangeError(
          `The file has ${docs.length} invoices. Import up to ${IMPORT_MAX_DOCUMENTS} at a time`,
        ),
      );
    const out = empty();
    out.ignoredColumns = t.ignored;
    const ready: Array<{ ref: string; input: Record<string, unknown> }> = [];
    for (const d of docs) {
      const head = d.rows[0]!;
      const problems = [...new Set(d.rows.flatMap((r) => r.problems))];
      if (d.rows.some((r) => r.customer !== head.customer || r.date !== head.date))
        problems.push('Every row of one invoice must have the same customer and invoice date');
      if (head.due && head.date && (head.due as string) < (head.date as string))
        problems.push('The due date is before the invoice date');
      const total = d.rows.reduce(
        (t2, r) =>
          t2 +
          (BigInt((r.line_ as { unitPrice: string }).unitPrice) *
            BigInt(Math.round(Number((r.line_ as { quantity: string }).quantity) * 1000))) /
            1000n,
        0n,
      );
      if (!problems.length && total <= 0n) problems.push('The invoice adds up to nothing');
      const dup = lookups.imported.has(d.ref.toLowerCase());
      const status = problems.length ? 'invalid' : dup ? 'duplicate' : 'ok';
      for (const r of d.rows)
        out.rows.push({
          line: r.line,
          label: `${d.ref} · ${(r.line_ as { description: string }).description}`,
          status,
          reason: problems.length ? problems.join('; ') : dup ? 'Already imported' : null,
        });
      out.documents.push({
        ref: d.ref,
        label: String(head.customerName),
        lines: d.rows.length,
        total: total.toString(),
        status,
      });
      if (status === 'ok')
        ready.push({
          ref: d.ref,
          input: {
            contactId: head.customer,
            issueDate: head.date,
            ...(head.due ? { dueDate: head.due } : {}),
            notes: `Imported (ref ${d.ref})${head.notes ? `: ${String(head.notes).slice(0, 900)}` : ''}`,
            lines: d.rows.map((r) => r.line_),
          },
        });
    }
    // rows with no Invoice Ref belong to no invoice
    for (const l of lines.filter((x) => !x.ref))
      out.rows.push({
        line: l.line,
        label: '(no ref)',
        status: 'invalid',
        reason: l.problems.join('; '),
      });
    if (commit) {
      for (const d of ready) {
        try {
          const made = await this.db.forTenant(a.tenantId, async (tx) => {
            const draft = await this.sales.createDraftIn(tx, a, d.input as never, {
              skipApproval: issue,
            });
            if (!issue) return { id: draft.id as string, number: null };
            await this.sales.issueIn(tx, a, draft.id, { skipCreditLimit: true });
            const n = (await tx.query(`SELECT number FROM sales_invoices WHERE id=$1`, [draft.id]))
              .rows[0];
            return { id: draft.id as string, number: n.number as string };
          });
          out.results.push({ ref: d.ref, ...made });
        } catch (e) {
          out.results.push({ ref: d.ref, error: (e as Error).message });
        }
      }
      out.committed = true;
    }
    return finish(out);
  }

  // ------------------------------------------------------------------------------------------------- receipts

  /**
   * Money already received, one receipt a row. A row naming an invoice is applied to that invoice; otherwise the
   * receipt settles the customer's oldest unpaid invoices, as one recorded on screen does. Receipts post to the
   * books, so nothing is recorded until the preview has been checked and confirmed.
   */
  async receipts(a: Actor, csv: string, commit: boolean): Promise<ImportResult> {
    let t;
    try {
      t = readTable(
        csv,
        {
          ref: ['Receipt Ref', 'Receipt No', 'Receipt number', 'Reference No', 'Ref'],
          customer: ['Customer', 'Customer name', 'Client', 'Paid by'],
          date: ['Date', 'Date received', 'Received date', 'Payment date'],
          amount: ['Amount', 'Amount received', 'Paid'],
          method: ['Method', 'Payment method', 'Paid by method'],
          bank: ['Paid into', 'Bank', 'Bank account'],
          reference: ['Payment reference', 'Transfer reference', 'Cheque number', 'Teller'],
          invoice: ['Invoice', 'Invoice No', 'Invoice number', 'Apply to'],
          notes: ['Notes', 'Memo'],
        },
        ['ref', 'customer', 'date', 'amount'],
      );
    } catch (e) {
      throw bad(e);
    }
    const lookups = await this.db.forTenant(a.tenantId, async (tx) => ({
      customers: await byName(tx, `is_customer`),
      banks: new Map(
        (
          await tx.query(`SELECT id, lower(btrim(name)) AS n FROM bank_accounts WHERE is_active`)
        ).rows.map((r) => [r.n as string, r.id as string]),
      ),
      invoices: new Map(
        (
          await tx.query(
            `SELECT i.id, lower(i.number) AS n, i.contact_id,
                    i.total - COALESCE((SELECT SUM(x.amount) FROM allocations x WHERE x.invoice_id = i.id), 0) AS owed
               FROM sales_invoices i WHERE i.status = 'issued' AND i.number IS NOT NULL`,
          )
        ).rows.map((r) => [
          r.n as string,
          { id: r.id as string, contactId: r.contact_id as string, owed: BigInt(r.owed) },
        ]),
      ),
      imported: new Set(
        (
          await tx.query(
            `SELECT lower(substring(notes FROM '^Imported \\(ref ([^)]*)\\)')) AS ref FROM receipts
              WHERE notes LIKE 'Imported (ref %'`,
          )
        ).rows.map((r) => r.ref as string),
      ),
    }));
    const METHODS: Record<string, string> = {
      cash: 'cash',
      'bank transfer': 'bank_transfer',
      transfer: 'bank_transfer',
      bank: 'bank_transfer',
      cheque: 'cheque',
      check: 'cheque',
      card: 'card',
      pos: 'pos',
      'mobile money': 'mobile_money',
      ussd: 'mobile_money',
    };
    const out = empty();
    out.ignoredColumns = t.ignored;
    if (t.rows.length > IMPORT_MAX_DOCUMENTS)
      throw bad(
        new RangeError(
          `The file has ${t.rows.length} receipts. Import up to ${IMPORT_MAX_DOCUMENTS} at a time`,
        ),
      );
    const seen = new Set<string>();
    const ready: Array<{ ref: string; input: Record<string, unknown> }> = [];
    for (const r of t.rows) {
      const problems: string[] = [];
      const ref = r.get('ref');
      const date = day(r.get('date'), 'Date');
      const amt = money(r.get('amount'), 'Amount');
      for (const e of [date.error, amt.error]) if (e) problems.push(e);
      if (!ref) problems.push('Receipt Ref is required');
      else if (seen.has(ref.toLowerCase()))
        problems.push('This Receipt Ref appears twice in the file');
      if (ref) seen.add(ref.toLowerCase());
      if (!amt.error && (amt.kobo === null || amt.kobo <= 0n))
        problems.push('Amount must be above zero');
      const cust = lookups.customers.get(r.get('customer').toLowerCase());
      if (!r.get('customer')) problems.push('Customer is required');
      else if (!cust)
        problems.push(
          `No active customer is called "${r.get('customer')}". Add or import them first`,
        );
      else if (cust === 'many')
        problems.push(`More than one customer is called "${r.get('customer')}"`);
      const rawMethod = r.get('method').trim().toLowerCase().replace(/_/g, ' ');
      const method = rawMethod ? METHODS[rawMethod] : 'bank_transfer';
      if (!method)
        problems.push(
          `Method "${r.get('method')}" is not one of cash, bank transfer, cheque, card, POS, mobile money`,
        );
      let bankId: string | undefined;
      if (r.get('bank') && method !== 'cash') {
        bankId = lookups.banks.get(r.get('bank').trim().toLowerCase());
        if (!bankId) problems.push(`No bank account is called "${r.get('bank')}"`);
      }
      let allocations: Array<{ invoiceId: string; amount: string }> | undefined;
      if (r.get('invoice')) {
        const inv = lookups.invoices.get(r.get('invoice').trim().toLowerCase());
        if (!inv) problems.push(`No unpaid invoice is numbered "${r.get('invoice')}"`);
        else if (typeof cust === 'string' && cust !== 'many' && inv.contactId !== cust)
          problems.push(`Invoice ${r.get('invoice')} belongs to another customer`);
        else if (amt.kobo !== null && amt.kobo > 0n) {
          // what is more than the invoice still owes stays as the customer's credit
          const apply = amt.kobo < inv.owed ? amt.kobo : inv.owed;
          allocations = apply > 0n ? [{ invoiceId: inv.id, amount: apply.toString() }] : [];
        }
      }
      const dup = Boolean(ref) && lookups.imported.has(ref.toLowerCase());
      const status = problems.length ? 'invalid' : dup ? 'duplicate' : 'ok';
      out.rows.push({
        line: r.line,
        label: `${ref || '(no ref)'} · ${r.get('customer')}`,
        status,
        reason: problems.length ? problems.join('; ') : dup ? 'Already imported' : null,
      });
      out.documents.push({
        ref: ref || `line ${r.line}`,
        label: r.get('customer'),
        lines: 1,
        total: (amt.kobo ?? 0n).toString(),
        status,
      });
      if (status === 'ok')
        ready.push({
          ref,
          input: {
            contactId: cust,
            receivedDate: date.date,
            method,
            amount: amt.kobo!.toString(),
            ...(bankId ? { bankAccountId: bankId } : {}),
            ...(r.get('reference') ? { reference: r.get('reference').slice(0, 120) } : {}),
            notes: `Imported (ref ${ref})${r.get('notes') ? `: ${r.get('notes').slice(0, 400)}` : ''}`,
            ...(allocations ? { allocations } : {}),
          },
        });
    }
    if (commit) {
      for (const d of ready) {
        try {
          const made = await this.sales.receipt(a, d.input as never);
          out.results.push({ ref: d.ref, id: made.id as string, number: made.number as string });
        } catch (e) {
          out.results.push({ ref: d.ref, error: (e as Error).message });
        }
      }
      out.committed = true;
    }
    return finish(out);
  }

  // ----------------------------------------------------------------------------------------- supplier payments

  /**
   * Money already paid to suppliers, one payment a row. They come in as drafts and go through approval like any
   * payment, so nothing reaches the books until someone who may approve payments posts them. A row naming a bill
   * is applied to it when posted.
   */
  async supplierPayments(a: Actor, csv: string, commit: boolean): Promise<ImportResult> {
    let t;
    try {
      t = readTable(
        csv,
        {
          ref: ['Payment Ref', 'Payment No', 'Ref'],
          supplier: ['Supplier', 'Supplier name', 'Vendor', 'Paid to'],
          date: ['Date', 'Payment date', 'Date paid'],
          amount: ['Amount', 'Amount paid', 'Paid'],
          method: ['Method', 'Payment method'],
          bank: ['Paid from', 'Bank', 'Bank account'],
          reference: ['Payment reference', 'Transfer reference', 'Cheque number'],
          bill: ['Bill', 'Bill No', 'Bill number', 'Supplier invoice', 'Apply to'],
          notes: ['Notes', 'Memo'],
        },
        ['ref', 'supplier', 'date', 'amount'],
      );
    } catch (e) {
      throw bad(e);
    }
    const lookups = await this.db.forTenant(a.tenantId, async (tx) => ({
      suppliers: await byName(tx, `is_supplier`),
      banks: new Map(
        (
          await tx.query(`SELECT id, lower(btrim(name)) AS n FROM bank_accounts WHERE is_active`)
        ).rows.map((r) => [r.n as string, r.id as string]),
      ),
      bills: (
        await tx.query(
          `SELECT b.id, lower(b.number) AS n, lower(b.supplier_ref) AS sref, b.contact_id,
                  b.total - COALESCE((SELECT SUM(x.amount) FROM payables_allocations x WHERE x.bill_id = b.id), 0) AS owed
             FROM bills b WHERE b.status = 'posted'`,
        )
      ).rows.map((r) => ({
        id: r.id as string,
        n: (r.n as string | null) ?? '',
        sref: (r.sref as string | null) ?? '',
        contactId: r.contact_id as string,
        owed: BigInt(r.owed),
      })),
      imported: new Set(
        (
          await tx.query(
            `SELECT lower(substring(notes FROM '^Imported \\(ref ([^)]*)\\)')) AS ref FROM supplier_payments
              WHERE notes LIKE 'Imported (ref %' AND status <> 'cancelled'`,
          )
        ).rows.map((r) => r.ref as string),
      ),
    }));
    const METHODS: Record<string, string> = {
      cash: 'cash',
      'bank transfer': 'bank_transfer',
      transfer: 'bank_transfer',
      bank: 'bank_transfer',
      cheque: 'cheque',
      check: 'cheque',
      card: 'card',
      pos: 'pos',
      'mobile money': 'mobile_money',
    };
    if (t.rows.length > IMPORT_MAX_DOCUMENTS)
      throw bad(
        new RangeError(
          `The file has ${t.rows.length} payments. Import up to ${IMPORT_MAX_DOCUMENTS} at a time`,
        ),
      );
    const out = empty();
    out.ignoredColumns = t.ignored;
    const seen = new Set<string>();
    const ready: Array<{ ref: string; input: Record<string, unknown> }> = [];
    for (const r of t.rows) {
      const problems: string[] = [];
      const ref = r.get('ref');
      const date = day(r.get('date'), 'Date');
      const amt = money(r.get('amount'), 'Amount');
      for (const e of [date.error, amt.error]) if (e) problems.push(e);
      if (!ref) problems.push('Payment Ref is required');
      else if (seen.has(ref.toLowerCase()))
        problems.push('This Payment Ref appears twice in the file');
      if (ref) seen.add(ref.toLowerCase());
      if (!amt.error && (amt.kobo === null || amt.kobo <= 0n))
        problems.push('Amount must be above zero');
      const sup = lookups.suppliers.get(r.get('supplier').toLowerCase());
      if (!r.get('supplier')) problems.push('Supplier is required');
      else if (!sup)
        problems.push(
          `No active supplier is called "${r.get('supplier')}". Add or import them first`,
        );
      else if (sup === 'many')
        problems.push(`More than one supplier is called "${r.get('supplier')}"`);
      const rawMethod = r.get('method').trim().toLowerCase().replace(/_/g, ' ');
      const method = rawMethod ? METHODS[rawMethod] : 'bank_transfer';
      if (!method)
        problems.push(
          `Method "${r.get('method')}" is not one of cash, bank transfer, cheque, card, POS, mobile money`,
        );
      let bankId: string | undefined;
      if (r.get('bank') && method !== 'cash') {
        bankId = lookups.banks.get(r.get('bank').trim().toLowerCase());
        if (!bankId) problems.push(`No bank account is called "${r.get('bank')}"`);
      }
      let allocations: Array<{ billId: string; amount: string }> | undefined;
      if (r.get('bill')) {
        const key = r.get('bill').trim().toLowerCase();
        const supId = typeof sup === 'string' && sup !== 'many' ? sup : null;
        const bill =
          lookups.bills.find((b) => b.n === key) ??
          lookups.bills.find((b) => b.sref === key && b.contactId === supId);
        if (!bill) problems.push(`No posted bill is numbered "${r.get('bill')}"`);
        else if (supId && bill.contactId !== supId)
          problems.push(`Bill ${r.get('bill')} belongs to another supplier`);
        else if (bill.owed <= 0n) problems.push(`Bill ${r.get('bill')} is already paid`);
        else if (amt.kobo !== null && amt.kobo > 0n) {
          const apply = amt.kobo < bill.owed ? amt.kobo : bill.owed;
          allocations = [{ billId: bill.id, amount: apply.toString() }];
        }
      }
      const dup = Boolean(ref) && lookups.imported.has(ref.toLowerCase());
      const status = problems.length ? 'invalid' : dup ? 'duplicate' : 'ok';
      out.rows.push({
        line: r.line,
        label: `${ref || '(no ref)'} · ${r.get('supplier')}`,
        status,
        reason: problems.length ? problems.join('; ') : dup ? 'Already imported' : null,
      });
      out.documents.push({
        ref: ref || `line ${r.line}`,
        label: r.get('supplier'),
        lines: 1,
        total: (amt.kobo ?? 0n).toString(),
        status,
      });
      if (status === 'ok')
        ready.push({
          ref,
          input: {
            contactId: sup,
            paymentDate: date.date,
            method,
            amount: amt.kobo!.toString(),
            ...(bankId ? { bankAccountId: bankId } : {}),
            ...(r.get('reference') ? { reference: r.get('reference').slice(0, 120) } : {}),
            notes: `Imported (ref ${ref})${r.get('notes') ? `: ${r.get('notes').slice(0, 400)}` : ''}`,
            ...(allocations ? { allocations } : {}),
          },
        });
    }
    if (commit) {
      for (const d of ready) {
        try {
          const made = await this.purchases.createPayment(a, d.input as never);
          out.results.push({ ref: d.ref, id: made.id as string, number: null });
        } catch (e) {
          out.results.push({ ref: d.ref, error: (e as Error).message });
        }
      }
      out.committed = true;
    }
    return finish(out);
  }

  // ---------------------------------------------------------------------------------------------------- bills

  async bills(a: Actor, csv: string, commit: boolean, post: boolean): Promise<ImportResult> {
    let t;
    try {
      t = readTable(
        csv,
        {
          ref: ['Bill Ref', 'Supplier Ref', 'Supplier invoice', 'Reference', 'Ref'],
          supplier: ['Supplier', 'Supplier name', 'Vendor'],
          date: ['Bill Date', 'Date', 'Invoice date'],
          due: ['Due Date', 'Due'],
          account: ['Account Code', 'Account', 'Expense account'],
          description: ['Description', 'Item', 'Details'],
          qty: ['Quantity', 'Qty'],
          price: ['Unit Price', 'Price', 'Rate', 'Amount'],
          vat: ['VAT %', 'VAT', 'Tax'],
          notes: ['Notes', 'Memo'],
        },
        ['ref', 'supplier', 'date', 'account', 'description', 'price'],
      );
    } catch (e) {
      throw bad(e);
    }
    const lookups = await this.db.forTenant(a.tenantId, async (tx) => ({
      suppliers: await byName(tx, `is_supplier`),
      accounts: await accountsByCode(tx),
      refs: new Set(
        (
          await tx.query(
            `SELECT contact_id || ':' || lower(btrim(supplier_ref)) AS k FROM bills
              WHERE supplier_ref IS NOT NULL AND status <> 'cancelled'`,
          )
        ).rows.map((r) => r.k as string),
      ),
    }));
    const lines: DocLine[] = t.rows.map((r) => {
      const problems: string[] = [];
      const date = day(r.get('date'), 'Bill date');
      const due = day(r.get('due'), 'Due date');
      const price = money(r.get('price'), 'Unit price');
      const q = quantity(r.get('qty'));
      const vat = percent(r.get('vat'), 'VAT');
      for (const e of [date.error, due.error, price.error, q.error, vat.error])
        if (e) problems.push(e);
      if (!r.get('ref')) problems.push('Bill Ref is required');
      if (!r.get('description')) problems.push('Description is required');
      if (!price.error && (price.kobo === null || price.kobo < 0n))
        problems.push('Unit price is required');
      const sup = lookups.suppliers.get(r.get('supplier').toLowerCase());
      if (!sup)
        problems.push(
          `No active supplier is called "${r.get('supplier')}". Add or import them first`,
        );
      else if (sup === 'many')
        problems.push(`More than one supplier is called "${r.get('supplier')}"`);
      const acc = lookups.accounts.get(r.get('account').toLowerCase());
      if (!acc) problems.push(`No account has the code "${r.get('account')}" (or it is a heading)`);
      return {
        ref: r.get('ref'),
        line: r.line,
        problems,
        supplier: typeof sup === 'string' && sup !== 'many' ? sup : null,
        supplierName: r.get('supplier'),
        date: date.date,
        due: due.date,
        notes: r.get('notes'),
        line_: {
          description: r.get('description').slice(0, 300),
          quantity: q.qty,
          unitPrice: (price.kobo ?? 0n).toString(),
          taxRateBp: vat.bp,
          accountId: acc ?? '',
        },
      };
    });
    // a bill is one supplier's invoice: the reference and the supplier together
    const docs = groupBy(lines.filter((l) => l.ref));
    if (docs.length > IMPORT_MAX_DOCUMENTS)
      throw bad(
        new RangeError(
          `The file has ${docs.length} bills. Import up to ${IMPORT_MAX_DOCUMENTS} at a time`,
        ),
      );
    const out = empty();
    out.ignoredColumns = t.ignored;
    const ready: Array<{ ref: string; input: Record<string, unknown> }> = [];
    for (const d of docs) {
      const head = d.rows[0]!;
      const problems = [...new Set(d.rows.flatMap((r) => r.problems))];
      if (d.rows.some((r) => r.supplier !== head.supplier || r.date !== head.date))
        problems.push('Every row of one bill must have the same supplier and bill date');
      if (head.due && head.date && (head.due as string) < (head.date as string))
        problems.push('The due date is before the bill date');
      const total = d.rows.reduce(
        (t2, r) =>
          t2 +
          (BigInt((r.line_ as { unitPrice: string }).unitPrice) *
            BigInt(Math.round(Number((r.line_ as { quantity: string }).quantity) * 1000))) /
            1000n,
        0n,
      );
      if (!problems.length && total <= 0n) problems.push('The bill adds up to nothing');
      const dup =
        Boolean(head.supplier) && lookups.refs.has(`${head.supplier}:${d.ref.toLowerCase()}`);
      const status = problems.length ? 'invalid' : dup ? 'duplicate' : 'ok';
      for (const r of d.rows)
        out.rows.push({
          line: r.line,
          label: `${d.ref} · ${(r.line_ as { description: string }).description}`,
          status,
          reason: problems.length
            ? problems.join('; ')
            : dup
              ? 'A bill with this reference from this supplier is already recorded'
              : null,
        });
      out.documents.push({
        ref: d.ref,
        label: String(head.supplierName),
        lines: d.rows.length,
        total: total.toString(),
        status,
      });
      if (status === 'ok')
        ready.push({
          ref: d.ref,
          input: {
            contactId: head.supplier,
            billDate: head.date,
            ...(head.due ? { dueDate: head.due } : {}),
            supplierRef: d.ref.slice(0, 100),
            notes: `Imported${head.notes ? `: ${String(head.notes).slice(0, 900)}` : ''}`,
            lines: d.rows.map((r) => r.line_),
          },
        });
    }
    for (const l of lines.filter((x) => !x.ref))
      out.rows.push({
        line: l.line,
        label: '(no ref)',
        status: 'invalid',
        reason: l.problems.join('; '),
      });
    if (commit) {
      for (const d of ready) {
        try {
          const made = (await this.purchases.createBill(a, d.input as never, {
            skipApproval: post,
          })) as {
            id: string;
          };
          let number: string | null = null;
          if (post) {
            const posted = (await this.purchases.postBill(a, made.id)) as {
              number?: string | null;
            };
            number = posted?.number ?? null;
          }
          out.results.push({ ref: d.ref, id: made.id, number });
        } catch (e) {
          out.results.push({ ref: d.ref, error: (e as Error).message });
        }
      }
      out.committed = true;
    }
    return finish(out);
  }

  // ---------------------------------------------------------------------------------------- opening journals

  async journals(a: Actor, csv: string, commit: boolean): Promise<ImportResult> {
    let t;
    try {
      t = readTable(
        csv,
        {
          ref: ['Reference', 'Ref', 'Journal', 'Journal Ref'],
          date: ['Date', 'Journal date'],
          account: ['Account Code', 'Account', 'Code'],
          debit: ['Debit', 'Dr'],
          credit: ['Credit', 'Cr'],
          lineMemo: ['Line Memo', 'Line description', 'Description'],
          memo: ['Memo', 'Narration', 'Journal memo'],
        },
        ['ref', 'date', 'account'],
      );
    } catch (e) {
      throw bad(e);
    }
    const accounts = await this.db.forTenant(a.tenantId, (tx) => accountsByCode(tx));
    const lines: DocLine[] = t.rows.map((r) => {
      const problems: string[] = [];
      const date = day(r.get('date'), 'Date');
      const dr = money(r.get('debit'), 'Debit');
      const cr = money(r.get('credit'), 'Credit');
      for (const e of [date.error, dr.error, cr.error]) if (e) problems.push(e);
      if (!date.date && !date.error) problems.push('Date is required');
      const d = dr.kobo ?? 0n;
      const c = cr.kobo ?? 0n;
      if (d < 0n || c < 0n) problems.push('Debits and credits are written as positive amounts');
      if (d > 0n === c > 0n)
        problems.push('Put an amount in either Debit or Credit, not both and not neither');
      const acc = accounts.get(r.get('account').toLowerCase());
      if (!acc) problems.push(`No account has the code "${r.get('account')}" (or it is a heading)`);
      if (!r.get('ref')) problems.push('Reference is required');
      return {
        ref: r.get('ref'),
        line: r.line,
        problems,
        date: date.date,
        memo: r.get('memo'),
        debit: d,
        credit: c,
        line_: {
          accountId: acc ?? '',
          ...(d > 0n ? { debit: d.toString() } : {}),
          ...(c > 0n ? { credit: c.toString() } : {}),
          ...(r.get('lineMemo') ? { memo: r.get('lineMemo').slice(0, 200) } : {}),
        },
        label: `${r.get('account')} ${d > 0n ? 'Dr' : 'Cr'}`,
      };
    });
    const docs = groupBy(lines.filter((l) => l.ref));
    const out = empty();
    out.ignoredColumns = t.ignored;
    const ready: Array<{ ref: string; input: Record<string, unknown> }> = [];
    for (const d of docs) {
      const head = d.rows[0]!;
      const problems = [...new Set(d.rows.flatMap((r) => r.problems))];
      if (d.rows.some((r) => r.date !== head.date))
        problems.push('Every row of one journal must have the same date');
      const dr = d.rows.reduce((s, r) => s + (r.debit as bigint), 0n);
      const cr = d.rows.reduce((s, r) => s + (r.credit as bigint), 0n);
      if (d.rows.length < 2) problems.push('A journal needs at least two lines');
      if (dr !== cr)
        problems.push(`Debits (${naira(dr)}) and credits (${naira(cr)}) do not balance`);
      if (d.rows.length > 100) problems.push('A journal can have up to 100 lines');
      const status = problems.length ? 'invalid' : 'ok';
      for (const r of d.rows)
        out.rows.push({
          line: r.line,
          label: `${d.ref} · ${String(r.label)}`,
          status,
          reason: problems.length ? problems.join('; ') : null,
        });
      out.documents.push({
        ref: d.ref,
        label: String(head.memo || d.ref),
        lines: d.rows.length,
        total: dr.toString(),
        status,
      });
      if (status === 'ok') {
        const memo = String(head.memo || `Opening balances (${d.ref})`).slice(0, 300);
        ready.push({
          ref: d.ref,
          input: {
            date: head.date,
            memo: memo.length >= 3 ? memo : `Journal ${d.ref}`,
            lines: d.rows.map((r) => r.line_),
          },
        });
      }
    }
    for (const l of lines.filter((x) => !x.ref))
      out.rows.push({
        line: l.line,
        label: '(no ref)',
        status: 'invalid',
        reason: l.problems.join('; '),
      });
    if (commit) {
      for (const d of ready) {
        try {
          const made = (await this.journalsSvc.create(a, d.input as never)) as {
            id: string;
            number?: string;
          };
          out.results.push({ ref: d.ref, id: made.id, number: made.number ?? null });
        } catch (e) {
          out.results.push({ ref: d.ref, error: (e as Error).message });
        }
      }
      out.committed = true;
    }
    return finish(out);
  }
}

async function byName(tx: Tx, flag: 'is_customer' | 'is_supplier'): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  const rows = (
    await tx.query(`SELECT id, lower(btrim(name)) AS n FROM contacts WHERE is_active AND ${flag}`)
  ).rows;
  for (const r of rows) m.set(r.n, m.has(r.n) ? 'many' : r.id);
  return m;
}

async function accountsByCode(tx: Tx): Promise<Map<string, string>> {
  return new Map(
    (
      await tx.query(
        `SELECT id, lower(btrim(code)) AS c FROM accounts WHERE is_active AND subtype IS DISTINCT FROM 'header'
           AND NOT COALESCE((flags->>'header')::boolean, false)`,
      )
    ).rows.map((r) => [r.c as string, r.id as string]),
  );
}

const naira = (k: bigint) =>
  `₦${(Number(k) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`;
