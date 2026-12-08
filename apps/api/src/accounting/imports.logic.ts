import { DomainError } from '../common/domain-error.js';
import { parseDate, parseMoney } from './banking.logic.js';

export const IMPORT_MAX_ROWS = 2000;
export const IMPORT_MAX_DOCUMENTS = 500;

export interface RowProblem {
  line: number;
  label: string;
  reason: string;
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');

export function parseCsvLines(text: string): Array<{ cells: string[]; line: number }> {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const delim = [',', ';', '\t']
    .map((d) => [d, first.split(d).length] as const)
    .sort((x, y) => y[1] - x[1])[0]![0];
  const out: Array<{ cells: string[]; line: number }> = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  const end = () => {
    row.push(cell);
    if (row.some((x) => x.trim() !== '')) out.push({ cells: row, line: start });
    row = [];
    cell = '';
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else {
        if (c === '\n') line++;
        cell += c;
      }
    } else if (c === '"') quoted = true;
    else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      end();
      line++;
      start = line;
    } else cell += c;
  }
  if (quoted) throw new RangeError('The file has an opening quote that is never closed');
  end();
  return out;
}

export function readTable<A extends Record<string, string[]>>(
  csv: string,
  aliases: A,
  required: Array<keyof A & string>,
): { rows: Array<{ line: number; get: (f: keyof A & string) => string }>; ignored: string[] } {
  type F = keyof A & string;
  const parsed = parseCsvLines(csv);
  if (parsed.length < 2)
    throw new RangeError('The file needs a header row and at least one row of data');
  const t = parsed.map((r) => r.cells);
  const head = t[0]!.map(norm);
  const col = {} as Record<F, number>;
  for (const f of Object.keys(aliases) as F[])
    col[f] = head.findIndex((h) => aliases[f]!.map(norm).includes(h));
  const missing = required.filter((f) => col[f] < 0);
  if (missing.length)
    throw new RangeError(
      `These columns are missing: ${missing.map((f) => aliases[f]![0]).join(', ')}. Download the template to see the titles`,
    );
  // every row keeps its line number in the file, so problems point at the right line
  const body = parsed.slice(1);
  if (body.length > IMPORT_MAX_ROWS)
    throw new RangeError(
      `The file has ${body.length} rows. Import up to ${IMPORT_MAX_ROWS} at a time`,
    );
  const used = new Set(Object.values(col) as number[]);
  return {
    ignored: t[0]!.filter((h, i) => h.trim() && !used.has(i)),
    rows: body.map(({ cells, line }) => ({
      line,
      get: (f: F) => (col[f] >= 0 ? (cells[col[f]] ?? '').trim() : ''),
    })),
  };
}

export function money(raw: string, what: string): { kobo: bigint | null; error?: string } {
  if (!raw) return { kobo: null };
  try {
    return { kobo: parseMoney(raw) };
  } catch {
    return { kobo: null, error: `${what} "${raw}" is not an amount` };
  }
}

export function day(raw: string, what: string): { date: string | null; error?: string } {
  if (!raw) return { date: null };
  try {
    return { date: parseDate(raw, 'dmy') };
  } catch {
    return { date: null, error: `${what} "${raw}" is not a date (use YYYY-MM-DD)` };
  }
}

export function percent(raw: string, what: string): { bp: number; error?: string } {
  const s = raw.replace(/[%\s]/g, '');
  if (!s) return { bp: 0 };
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s) || Number(s) > 100)
    return { bp: 0, error: `${what} "${raw}" must be a percentage from 0 to 100` };
  return { bp: Math.round(Number(s) * 100) };
}

export function quantity(raw: string): { qty: string; error?: string } {
  const s = raw.replace(/[,\s]/g, '');
  if (!s) return { qty: '1' };
  if (!/^\d{1,9}(\.\d{1,3})?$/.test(s) || Number(s) <= 0)
    return { qty: '1', error: `Quantity "${raw}" must be a positive number` };
  return { qty: s };
}

export const yes = (raw: string) => /^(y|yes|true|1)$/i.test(raw.trim());

export function groupBy<R extends { ref: string }>(rows: R[]): Array<{ ref: string; rows: R[] }> {
  const map = new Map<string, R[]>();
  for (const r of rows) map.set(r.ref.toLowerCase(), [...(map.get(r.ref.toLowerCase()) ?? []), r]);
  return [...map.values()].map((rs) => ({ ref: rs[0]!.ref, rows: rs }));
}

// ----------------------------------------------------------------------------- the preview every import returns

export interface ImportResult {
  committed: boolean;
  summary: {
    rows: number;
    ok: number;
    invalid: number;
    duplicate: number;
    documents: number;
    created: number;
  };
  ignoredColumns: string[];
  rows: Array<{
    line: number;
    label: string;
    status: 'ok' | 'invalid' | 'duplicate';
    reason: string | null;
  }>;

  documents: Array<{
    ref: string;
    label: string;
    lines: number;
    total: string;
    status: 'ok' | 'invalid' | 'duplicate';
  }>;

  results: Array<{ ref: string; id?: string; number?: string | null; error?: string }>;
}

export const bad = (e: unknown) => new DomainError('INVALID_CSV', 422, (e as Error).message);
export const empty = (): ImportResult => ({
  committed: false,
  summary: { rows: 0, ok: 0, invalid: 0, duplicate: 0, documents: 0, created: 0 },
  ignoredColumns: [],
  rows: [],
  documents: [],
  results: [],
});

export function finish(out: ImportResult): ImportResult {
  out.summary = {
    rows: out.rows.length,
    ok: out.rows.filter((r) => r.status === 'ok').length,
    invalid: out.rows.filter((r) => r.status === 'invalid').length,
    duplicate: out.rows.filter((r) => r.status === 'duplicate').length,
    documents: out.documents.length,
    created: out.results.filter((r) => r.id).length,
  };
  out.rows.sort((x, y) => x.line - y.line);
  return out;
}
