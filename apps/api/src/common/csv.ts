/**
 * The one CSV cell encoder for every export. Besides quoting, it defuses spreadsheet formulas: a cell that starts
 * with = + - @ (or a tab or carriage return) gets a leading apostrophe, so a value a business typed, such as a
 * customer named =HYPERLINK(...), is shown as text instead of running when staff open the file in Excel.
 * Plain numbers ("-500", "1,250.00") cannot be formulas, so they are left alone and stay numbers.
 */
export function csvCell(v: unknown): string {
  let s =
    v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d[\d.,]*$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const csvRow = (cells: unknown[]): string => cells.map(csvCell).join(',') + '\r\n';
