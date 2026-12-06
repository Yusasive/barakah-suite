import { DomainError } from '../../common/domain-error.js';

/** One page of a staff work queue (OPS-04). Queues used to stop silently at 100-250 rows. */
export interface Page {
  limit: number;
  offset: number;
}
export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 200;

/** Reads ?limit=&offset= from a query string; anything that is not a sensible whole number is refused. */
export function readPage(rawLimit?: string | number, rawOffset?: string | number): Page {
  const limit = rawLimit === undefined || rawLimit === '' ? DEFAULT_PAGE_SIZE : Number(rawLimit);
  const offset = rawOffset === undefined || rawOffset === '' ? 0 : Number(rawOffset);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE)
    throw new DomainError(
      'VALIDATION_ERROR',
      422,
      `limit must be a whole number from 1 to ${MAX_PAGE_SIZE}`,
    );
  if (!Number.isInteger(offset) || offset < 0 || offset > 1_000_000)
    throw new DomainError('VALIDATION_ERROR', 422, 'offset must be a whole number of 0 or more');
  return { limit, offset };
}

/** The LIMIT/OFFSET of a query. Both numbers were checked by readPage, so they are safe in SQL text. */
export const pageSql = (p: Page) => `LIMIT ${Math.trunc(p.limit)} OFFSET ${Math.trunc(p.offset)}`;

/** Takes the window-function total (count(*) OVER() AS total_count) off each row and reports it once. */
export function paged<T extends Record<string, unknown>>(
  rows: T[],
  p: Page,
): { rows: Array<Omit<T, 'total_count'>>; total: number; limit: number; offset: number } {
  const total = rows.length ? Number(rows[0]!.total_count) : 0;
  return {
    rows: rows.map(({ total_count: _t, ...r }) => r),
    total,
    limit: p.limit,
    offset: p.offset,
  };
}
