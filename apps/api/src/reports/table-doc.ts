/**
 * A report as a plain table: what the screen shows, what the PDF prints and what the spreadsheet holds. Every report is built
 * once into this shape, so the three outputs cannot disagree. Money cells carry integer kobo and are only formatted when written.
 */
export interface TableColumn {
  key: string;
  label: string;
  kind?: 'text' | 'money' | 'int';
  /** Relative width in the PDF. */
  weight?: number;
}
export type RowStyle = 'normal' | 'heading' | 'subtotal' | 'total' | 'muted';
export interface TableRow {
  cells: Record<string, string | bigint | number | null | undefined>;
  style?: RowStyle;
}
export interface TableDoc {
  company: string;
  title: string;
  subtitle?: string;
  columns: TableColumn[];
  rows: TableRow[];
  notes?: string[];
  /** Name of the sheet and the file, without extension. */
  slug: string;
}

/** 123456 kobo becomes "1,234.56". Integer maths only. */
export function formatKobo(kobo: bigint): string {
  const neg = kobo < 0n;
  const abs = neg ? -kobo : kobo;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${whole}.${(abs % 100n).toString().padStart(2, '0')}`;
}

export function cellText(col: TableColumn, v: TableRow['cells'][string]): string {
  if (v === null || v === undefined || v === '') return '';
  if (col.kind === 'money') return formatKobo(typeof v === 'bigint' ? v : BigInt(v));
  return String(v);
}

/** A file name safe for a Content-Disposition header: letters, digits, dot, dash and underscore only. */
export const safeFileName = (s: string): string =>
  s
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80) || 'report';
