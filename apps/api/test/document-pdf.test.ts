import { describe, expect, it } from 'vitest';
import { type DocLayout, renderDocument } from '../src/accounting/document-pdf.js';

/** Pages in a PDF, counted from its page objects. */
const pages = (b: Buffer) => (b.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;

const base = (rows: number, extra: Partial<DocLayout> = {}): DocLayout => ({
  company: { name: 'Ade Stores Ltd', lines: ['12 Market Road, Ibadan', '0803 123 4567'] },
  kind: 'INVOICE',
  number: 'INV-00001',
  status: 'submitted',
  meta: [
    ['Invoice date', '2026-11-01'],
    ['Due date', '2026-11-15'],
  ],
  party: { label: 'Bill to', lines: ['Bola Ventures', 'Ikeja, Lagos'] },
  columns: [
    { label: '#', weight: 0.6 },
    { label: 'Description', weight: 5 },
    { label: 'Amount', align: 'right', weight: 2 },
  ],
  rows: Array.from({ length: rows }, (_, i) => [
    String(i + 1),
    `Rice 50kg bag ${i + 1}`,
    '90,000.00',
  ]),
  totals: [{ label: 'Total', value: 9000000n, strong: true }],
  payment: { title: 'Payment details', lines: ['Bank: GTBank', 'Account number: 0123456789'] },
  ...extra,
});

describe('printed documents', () => {
  it('a short invoice is exactly one page, with the footer, QR, terms and signatures on it', async () => {
    const pdf = await renderDocument(
      base(5, {
        terms: 'Goods once sold are not returnable.\nPayment within 14 days.',
        notes: 'Thank you for your business.',
        signatures: ['Sales person: Ada Obi', 'Received by (name, signature, date)'],
        qr: 'Ade Stores Ltd\nInvoice INV-00001',
        branding: true,
      }),
      new Date('2026-11-26T10:00:00Z'),
    );
    expect(pages(pdf)).toBe(1);
  });

  it.each(['classic', 'modern', 'minimal'] as const)(
    'the %s template keeps a short invoice on one page',
    async (template) => {
      const pdf = await renderDocument(base(3, { template, signatures: ['A', 'B'] }), new Date());
      expect(pages(pdf)).toBe(1);
    },
  );

  it('without the branding line it is still one page', async () => {
    expect(pages(await renderDocument(base(2, { branding: false }), new Date()))).toBe(1);
  });

  it('a long invoice runs on to as many pages as it needs, and no more', async () => {
    const pdf = await renderDocument(
      base(60, { signatures: ['A', 'B'], terms: 'x '.repeat(200) }),
      new Date(),
    );
    const n = pages(pdf);
    expect(n).toBeGreaterThanOrEqual(2);
    expect(n).toBeLessThanOrEqual(3);
  });
});
