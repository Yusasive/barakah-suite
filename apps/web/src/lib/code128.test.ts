import { canEncode128, code128Bars, code128Widths } from './code128';

describe('Code 128 barcodes', () => {
  it('draws start, one symbol per character, the check symbol and stop', () => {
    const w = code128Widths('RICE-50');
    // 11 modules per symbol (start + 7 characters + check), 13 for stop
    expect(w.reduce((a, b) => a + b, 0)).toBe(11 * 9 + 13);
    // bars and spaces alternate, starting and ending with a bar
    expect(w.length % 2).toBe(1);
  });
  it('leaves a quiet zone either side', () => {
    const b = code128Bars('A');
    expect(b.bars[0]!.x).toBe(10);
    expect(b.width).toBe(10 + 11 * 3 + 13 + 10);
  });
  it('refuses what a scanner could not read back', () => {
    expect(canEncode128('')).toBe(false);
    expect(canEncode128('Ṣẹ')).toBe(false);
    expect(canEncode128('SKU 001')).toBe(true);
  });
});
