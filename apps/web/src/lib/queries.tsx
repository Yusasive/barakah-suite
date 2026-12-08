'use client';
import {
  QueryClient,
  QueryClientProvider,
  type QueryClient as QC,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { api, ApiError, type RequestOptions } from './api';
import { useSession } from './session';

export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            gcTime: 5 * 60_000,
            refetchOnWindowFocus: false,
            // A refusal (403, 404, 402) will not change by asking again; only network and server trouble is retried.
            retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
          },
        },
      }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

export function useApi<T>(
  path: string,
  query?: RequestOptions['query'],
  opts: { enabled?: boolean; refetchMs?: number; staleTime?: number } = {},
): UseQueryResult<T, ApiError> {
  const { state } = useSession();
  const tenant = state.status === 'ready' ? (state.me.tenant?.id ?? 'none') : 'none';
  return useQuery<T, ApiError>({
    queryKey: [tenant, path, query ?? null],
    queryFn: () => api<T>(path, { query }),
    enabled: state.status === 'ready' && (opts.enabled ?? true),
    refetchInterval: opts.refetchMs,
    staleTime: opts.staleTime,
  });
}

/**
 * Refetch every useApi query for these paths. useApi keys are [tenant, path, query], so a plain
 * invalidateQueries({ queryKey: [path] }) matches nothing (the first key part is the tenant).
 */
export function invalidateApi(qc: QC, ...paths: string[]): Promise<void> {
  return qc.invalidateQueries({ predicate: (q) => paths.includes(q.queryKey[1] as string) });
}
