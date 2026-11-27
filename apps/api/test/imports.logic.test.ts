import { describe, expect, it } from 'vitest';
import {
  day,
  groupBy,
  money,
  parseCsvLines,
  percent,
  quantity,
  readTable,
} from '../src/accounting/imports.logic.js';

describe('reading migration spreadsheets', () => {
  it('finds columns by title in any order, ignores blank rows, and says which columns it did not use', () => {
    const t = readTable(
      '\uFEFFQty,Invoice No,Customer,Colour\n2,INV-1,Ade Stores,red\n,,,\n1,INV-1,Ade Stores,blue\n',
      { ref: ['Invoice Ref', 'Invoice No'], customer: ['Customer'], qty: ['Quantity', 'Qty'] },
      ['ref', 'customer'],
    );
    expect(t.rows.map((r) => [r.line, r.get('ref'), r.get('qty')])).toEqual([
      [2, 'INV-1', '2'],
      [4, 'INV-1', '1'],
    ]);
    expect(t.ignored).toEqual(['Colour']);
  });
  it('names the missing columns', () => {
    expect(() =>
      readTable('Name\nx\n', { ref: ['Invoice Ref'], name: ['Name'] }, ['ref', 'name']),
    ).toThrow(/missing: Invoice Ref/);
  });
  it('reads naira, dates, percentages and quantities as people write them', () => {
    expect(money('₦1,250.50', 'Price').kobo).toBe(125050n);
    expect(money('abc', 'Price').error).toMatch(/not an amount/);
    expect(money('', 'Price').kobo).toBeNull();
    expect(day('05/11/2026', 'Date').date).toBe('2026-11-05');
    expect(day('2026-11-05', 'Date').date).toBe('2026-11-05');
    expect(day('31/02/2026', 'Date').error).toMatch(/not a date/);
    expect(percent('7.5%', 'VAT').bp).toBe(750);
    expect(percent('150', 'VAT').error).toBeTruthy();
    expect(quantity('').qty).toBe('1');
    expect(quantity('2.5').qty).toBe('2.5');
    expect(quantity('-1').error).toBeTruthy();
  });
  it('groups rows into documents by reference, whatever the case, in file order', () => {
    const g = groupBy([
      { ref: 'B-2', n: 1 },
      { ref: 'a-1', n: 2 },
      { ref: 'b-2', n: 3 },
    ]);
    expect(g.map((d) => [d.ref, d.rows.length])).toEqual([
      ['B-2', 2],
      ['a-1', 1],
    ]);
  });

  it('keeps true file lines when a quoted cell runs over two lines', () => {
    const rows = parseCsvLines('Name,Address\nAde,"12 Market Rd\nIbadan"\n\nBola,Ikeja\n');
    expect(rows.map((r) => [r.line, r.cells[0]])).toEqual([
      [1, 'Name'],
      [2, 'Ade'],
      [5, 'Bola'],
    ]);
    expect(rows[1]!.cells[1]).toBe('12 Market Rd\nIbadan');
  });
});
