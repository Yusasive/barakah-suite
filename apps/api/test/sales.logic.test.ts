import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validatePosting } from '../src/core/ledger/domain/posting.js';
import {
  ageingBucket,
  autoAllocate,
  creditNoteLines,
  divRound,
  documentTotals,
  invoiceLines,
  invoiceStatus,
  lineAmounts,
  receiptLines,
} from '../src/accounting/sales.logic.js';

const L = (q: number, p: number, d = 0, t = 750) =>
  lineAmounts({ quantityMilli: BigInt(q), unitPrice: BigInt(p), discountBp: d, taxRateBp: t });

describe('line amounts', () => {
  it('computes a plain line with 7.5% VAT', () => {
    // 2 x N10,000.00, VAT 7.5%
    expect(L(2000, 1_000_000)).toEqual({
      gross: 2_000_000n,
      discount: 0n,
      net: 2_000_000n,
      vat: 150_000n,
      total: 2_150_000n,
    });
  });
  it('applies the discount before the tax', () => {
    // N1,000.00 less 10% = 900.00; VAT 67.50
    expect(L(1000, 100_000, 1000)).toMatchObject({
      discount: 10_000n,
      net: 90_000n,
      vat: 6_750n,
      total: 96_750n,
    });
  });
  it('rounds half up, at the kobo', () => {
    expect(divRound(5n, 2n)).toBe(3n);
    expect(divRound(4n, 2n)).toBe(2n);
    expect(divRound(1n, 3n)).toBe(0n);
    expect(divRound(2n, 3n)).toBe(1n);
    // 1.5 x N0.01 = 1.5 kobo, rounds to 2
    expect(L(1500, 1, 0, 0).gross).toBe(2n);
  });
  it('refuses impossible input', () => {
    expect(() => L(0, 100)).toThrow();
    expect(() => L(1000, -1)).toThrow();
    expect(() => L(1000, 100, 10_001)).toThrow();
    expect(() => L(1000, 100, 0, -1)).toThrow();
  });
  it('a zero rate or a 100% discount leave exact amounts', () => {
    expect(L(1000, 100_000, 0, 0).vat).toBe(0n);
    expect(L(1000, 100_000, 10_000)).toMatchObject({ net: 0n, vat: 0n, total: 0n });
  });
  it('properties: net + discount = gross, total = net + vat, nothing negative, discount never above gross', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5_000_000 }),
        fc.integer({ min: 0, max: 10_000_000_000 }),
        fc.integer({ min: 0, max: 10_000 }),
        fc.integer({ min: 0, max: 10_000 }),
        (q, p, d, t) => {
          const a = L(q, p, d, t);
          expect(a.net + a.discount).toBe(a.gross);
          expect(a.total).toBe(a.net + a.vat);
          expect(a.discount <= a.gross && a.net >= 0n && a.vat >= 0n).toBe(true);
        },
      ),
    );
  });
});

describe('document totals', () => {
  it('are the sum of the lines, so VAT is never rounded on the total', () => {
    // Three lines whose VAT each rounds up: the document shows the sum of what each line shows.
    const lines = [L(1000, 33, 0, 750), L(1000, 33, 0, 750), L(1000, 33, 0, 750)];
    const t = documentTotals(lines);
    expect(t.vat).toBe(lines.reduce((s, l) => s + l.vat, 0n));
    expect(t.total).toBe(t.net + t.vat);
  });
});

describe('posting an invoice', () => {
  const contact = '11111111-1111-1111-1111-111111111111';
  it('balances: receivable equals revenue plus VAT, with or without VAT', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            fc.integer({ min: 1, max: 100_000 }),
            fc.integer({ min: 1, max: 1_000_000_000 }),
            fc.integer({ min: 0, max: 5000 }),
            fc.constantFrom(0, 750),
          ),
          { minLength: 1, maxLength: 8 },
        ),
        (rows) => {
          const t = documentTotals(rows.map(([q, p, d, tax]) => L(q, p, d, tax)));
          fc.pre(t.total > 0n);
          expect(() =>
            validatePosting({
              entryDate: '2026-01-01',
              sourceType: 'x',
              sourceId: 'y',
              currency: 'NGN',
              lines: invoiceLines(t, contact),
            }),
          ).not.toThrow();
          expect(() =>
            validatePosting({
              entryDate: '2026-01-01',
              sourceType: 'x',
              sourceId: 'y',
              currency: 'NGN',
              lines: creditNoteLines(t, contact),
            }),
          ).not.toThrow();
        },
      ),
    );
  });
  it('puts the receivable against the customer and omits the VAT line when there is none', () => {
    const t = documentTotals([L(1000, 100_000, 0, 0)]);
    const lines = invoiceLines(t, contact);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      accountKey: 'AR_CONTROL',
      debit: 100_000n,
      contactId: contact,
    });
  });
  it('a receipt debits cash or bank and credits the receivable', () => {
    expect(receiptLines(500n, 'cash', contact)[0]!.accountKey).toBe('CASH');
    expect(receiptLines(500n, 'pos', contact)[0]!.accountKey).toBe('BANK_DEFAULT');
    expect(receiptLines(500n, 'cheque', contact)[1]).toMatchObject({
      accountKey: 'AR_CONTROL',
      credit: 500n,
    });
  });
});

describe('status', () => {
  const base = {
    issued: true,
    cancelled: false,
    total: 1000n,
    settled: 0n,
    dueDate: '2026-02-01',
    today: '2026-01-15',
  };
  it('is derived from the facts', () => {
    expect(invoiceStatus({ ...base, issued: false })).toBe('draft');
    expect(invoiceStatus(base)).toBe('submitted');
    expect(invoiceStatus({ ...base, settled: 400n })).toBe('partially_paid');
    expect(invoiceStatus({ ...base, settled: 1000n })).toBe('paid');
    expect(invoiceStatus({ ...base, today: '2026-02-02' })).toBe('overdue');
    expect(invoiceStatus({ ...base, today: '2026-02-02', settled: 1000n })).toBe('paid'); // paid late is still paid
    expect(invoiceStatus({ ...base, cancelled: true })).toBe('cancelled');
    expect(invoiceStatus({ ...base, today: '2026-02-01' })).toBe('submitted'); // due today is not late
  });
});

describe('ageing', () => {
  it('buckets by days past due', () => {
    const d = (n: number) =>
      ageingBucket(
        '2026-01-01',
        new Date(Date.parse('2026-01-01') + n * 86_400_000).toISOString().slice(0, 10),
      );
    expect([d(-5), d(0), d(1), d(30), d(31), d(60), d(61), d(90), d(91)]).toEqual([
      'current',
      'current',
      'd1_30',
      'd1_30',
      'd31_60',
      'd31_60',
      'd61_90',
      'd61_90',
      'over_90',
    ]);
  });
});

describe('allocating a receipt', () => {
  it('pays the oldest first and keeps the remainder as customer credit', () => {
    const r = autoAllocate(1500n, [
      { id: 'b', due: '2026-02-10', outstanding: 1000n },
      { id: 'a', due: '2026-01-10', outstanding: 800n },
    ]);
    expect(r.allocations).toEqual([
      { id: 'a', amount: 800n },
      { id: 'b', amount: 700n },
    ]);
    expect(r.unallocated).toBe(0n);
    expect(autoAllocate(5000n, [{ id: 'a', due: '2026-01-10', outstanding: 800n }])).toEqual({
      allocations: [{ id: 'a', amount: 800n }],
      unallocated: 4200n,
    });
  });
  it('properties: never over-allocates an invoice, and allocated + unallocated = amount', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.array(fc.integer({ min: 0, max: 100_000 }), { maxLength: 8 }),
        (amt, outs) => {
          const owing = outs.map((o, i) => ({
            id: `i${i}`,
            due: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
            outstanding: BigInt(o),
          }));
          const r = autoAllocate(BigInt(amt), owing);
          expect(r.allocations.reduce((s, a) => s + a.amount, 0n) + r.unallocated).toBe(
            BigInt(amt),
          );
          for (const a of r.allocations)
            expect(a.amount <= owing.find((o) => o.id === a.id)!.outstanding && a.amount > 0n).toBe(
              true,
            );
        },
      ),
    );
  });
});

import {
  billPostingLines,
  requisitionLines,
  supplierCreditPostingLines,
  supplierPaymentLines,
} from '../src/accounting/sales.logic.js';

describe('purchase postings', () => {
  const contact = '22222222-2222-2222-2222-222222222222';
  const ok = (lines: ReturnType<typeof billPostingLines>) =>
    validatePosting({
      entryDate: '2026-01-01',
      sourceType: 'x',
      sourceId: 'y',
      currency: 'NGN',
      lines,
    });
  it('a bill debits each cost and the input VAT, and credits the payable; same-account costs are combined', () => {
    const lines = billPostingLines(
      [
        { code: '6200', net: 1000n },
        { code: '6200', net: 500n },
        { code: '6300', net: 2000n },
      ],
      262n,
      3762n,
      contact,
    );
    expect(lines.filter((l) => l.accountCode === '6200')).toEqual([
      { accountCode: '6200', debit: 1500n, branchId: undefined },
    ]);
    expect(lines.at(-1)).toMatchObject({
      accountKey: 'AP_CONTROL',
      credit: 3762n,
      contactId: contact,
    });
    expect(() => ok(lines)).not.toThrow();
  });
  it('balances for any mix, with and without VAT, and so does its mirror', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            fc.constantFrom('6200', '6300', '1500'),
            fc.integer({ min: 1, max: 1_000_000_000 }),
          ),
          { minLength: 1, maxLength: 8 },
        ),
        fc.constantFrom(0, 750),
        (rows, rate) => {
          const parts = rows.map(([code, net]) => ({ code, net: BigInt(net) }));
          const net = parts.reduce((s, p) => s + p.net, 0n);
          const vat = (net * BigInt(rate)) / 10_000n;
          expect(() => ok(billPostingLines(parts, vat, net + vat, contact))).not.toThrow();
          expect(() =>
            ok(supplierCreditPostingLines(parts, vat, net + vat, contact)),
          ).not.toThrow();
        },
      ),
    );
  });
  it('payments and requisitions balance and pick cash or bank', () => {
    expect(supplierPaymentLines(100n, 'cash', contact)[1]!.accountKey).toBe('CASH');
    expect(supplierPaymentLines(100n, 'cheque', contact)[1]!.accountKey).toBe('BANK_DEFAULT');
    expect(() => ok(supplierPaymentLines(100n, 'pos', contact))).not.toThrow();
    expect(() => ok(requisitionLines(100n, '6200', 'cash'))).not.toThrow();
  });
});
