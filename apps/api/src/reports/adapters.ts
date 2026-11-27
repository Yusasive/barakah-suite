import type { TableDoc } from './table-doc.js';

/** Adapters from reports built elsewhere (ageing, statements, cash books) to the shared table, so they export the same way. */
type Json = Record<string, any>;
const k = (v: unknown) => BigInt(String(v));

export function ageingDoc(company: string, title: string, slugPrefix: string, j: Json): TableDoc {
  const cols = [
    { key: 'name', label: 'Name', weight: 4 },
    { key: 'current', label: 'Current', kind: 'money' as const, weight: 2 },
    { key: 'd1_30', label: '1-30 days', kind: 'money' as const, weight: 2 },
    { key: 'd31_60', label: '31-60', kind: 'money' as const, weight: 2 },
    { key: 'd61_90', label: '61-90', kind: 'money' as const, weight: 2 },
    { key: 'over_90', label: 'Over 90', kind: 'money' as const, weight: 2 },
    { key: 'total', label: 'Total', kind: 'money' as const, weight: 2 },
    { key: 'credit', label: 'Credit held', kind: 'money' as const, weight: 2 },
    { key: 'net', label: 'Net', kind: 'money' as const, weight: 2 },
  ];
  const line = (r: Json, name: string) => ({
    name,
    current: k(r.current),
    d1_30: k(r.d1_30),
    d31_60: k(r.d31_60),
    d61_90: k(r.d61_90),
    over_90: k(r.over_90),
    total: k(r.total),
    credit: k(r.unappliedCredit),
    net: k(r.net),
  });
  return {
    company,
    title,
    subtitle: `As at ${j.asOf}. Amounts in naira`,
    slug: `${slugPrefix}-${j.asOf}`,
    columns: cols,
    rows: [
      ...j.rows.map((r: Json) => ({ cells: line(r, r.name) })),
      { style: 'total' as const, cells: line(j.totals, 'Total') },
    ],
    notes: [
      'Net is the amount owing less any credit held (money received or credited and not yet applied). It equals the control account in the ledger.',
    ],
  };
}

export function statementDoc(
  company: string,
  j: Json,
  labels: { charges: string; payments: string; closing: string } = {
    charges: 'Charges',
    payments: 'Payments',
    closing: 'Closing balance (amount owing)',
  },
): TableDoc {
  return {
    company,
    title: `Statement: ${j.contact.name}`,
    subtitle: `${j.from ?? 'Start'} to ${j.to ?? 'today'}. Amounts in naira`,
    slug: `statement-${j.contact.name}-${j.to ?? 'today'}`,
    columns: [
      { key: 'date', label: 'Date', weight: 2 },
      { key: 'document', label: 'Document', weight: 2 },
      { key: 'type', label: 'Type', weight: 2 },
      { key: 'memo', label: 'Details', weight: 5 },
      { key: 'debit', label: labels.charges, kind: 'money', weight: 2 },
      { key: 'credit', label: labels.payments, kind: 'money', weight: 2 },
      { key: 'balance', label: 'Balance', kind: 'money', weight: 2 },
    ],
    rows: [
      { style: 'muted', cells: { memo: 'Opening balance', balance: k(j.openingBalance) } },
      ...j.rows.map((r: Json) => ({
        cells: {
          date: r.date,
          document: r.document,
          type: r.type,
          memo: r.memo,
          debit: k(r.debit),
          credit: k(r.credit),
          balance: k(r.balance),
        },
      })),
      {
        style: 'total' as const,
        cells: { memo: labels.closing, balance: k(j.closingBalance) },
      },
    ],
  };
}

export function cashBookDoc(company: string, j: Json): TableDoc {
  return {
    company,
    title: `Cash and bank book: ${j.account.code} ${j.account.name}`,
    subtitle: `${j.from ?? 'Start'} to ${j.to ?? 'today'}. Amounts in naira`,
    slug: `book-${j.account.code}-${j.to ?? 'today'}`,
    columns: [
      { key: 'date', label: 'Date', weight: 2 },
      { key: 'no', label: 'Entry', weight: 1 },
      { key: 'type', label: 'Type', weight: 2 },
      { key: 'memo', label: 'Details', weight: 5 },
      { key: 'received', label: 'Received', kind: 'money', weight: 2 },
      { key: 'paid', label: 'Paid', kind: 'money', weight: 2 },
      { key: 'balance', label: 'Balance', kind: 'money', weight: 2 },
    ],
    rows: [
      { style: 'muted', cells: { memo: 'Opening balance', balance: k(j.openingBalance) } },
      ...j.rows.map((r: Json) => ({
        cells: {
          date: r.date,
          no: r.entryNo,
          type: r.type,
          memo: r.memo,
          received: k(r.received),
          paid: k(r.paid),
          balance: k(r.balance),
        },
      })),
      {
        style: 'total' as const,
        cells: {
          memo: 'Closing balance',
          received: k(j.totalReceived),
          paid: k(j.totalPaid),
          balance: k(j.closingBalance),
        },
      },
    ],
  };
}
