export interface TableColumn {
  key: string;
  label: string;
  kind?: 'text' | 'money' | 'int';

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

  slug: string;
}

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

export const safeFileName = (s: string): string =>
  s
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80) || 'report';
