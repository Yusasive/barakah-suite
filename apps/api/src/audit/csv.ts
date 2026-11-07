/** CSV for spreadsheet users. Cells that start with = + - @ are prefixed so Excel never runs them as formulas. */
export function csvCell(v: unknown): string {
  let s =
    v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export const csvRow = (cells: unknown[]): string => cells.map(csvCell).join(',') + '\r\n';
