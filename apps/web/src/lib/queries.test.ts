import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { invalidateApi } from './queries';

describe('invalidateApi', () => {
  it('marks useApi queries for the path stale, whatever the tenant and query, and leaves others alone', async () => {
    const qc = new QueryClient();
    const key = (tenant: string, path: string, query: unknown = null) => [tenant, path, query];
    qc.setQueryData(key('t1', '/amanah/summary'), 1);
    qc.setQueryData(key('t2', '/amanah/summary', { a: 1 }), 2);
    qc.setQueryData(key('t1', '/funding/applications'), 3);

    await invalidateApi(qc, '/amanah/summary');

    const stale = (k: unknown[]) => qc.getQueryState(k)?.isInvalidated;
    expect(stale(key('t1', '/amanah/summary'))).toBe(true);
    expect(stale(key('t2', '/amanah/summary', { a: 1 }))).toBe(true);
    expect(stale(key('t1', '/funding/applications'))).toBe(false);
  });
});
