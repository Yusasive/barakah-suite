import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetForTests,
  api,
  ApiError,
  getAccessToken,
  refreshSession,
  setAccessToken,
  setSessionLostHandler,
} from './api';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
const problem = (status: number, code: string, detail: string, extra: object = {}) =>
  json({ status, code, detail, ...extra }, status, { 'content-type': 'application/problem+json' });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  __resetForTests();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const calls = (path: string) => fetchMock.mock.calls.filter(([u]) => String(u).includes(path));

describe('api', () => {
  it('sends the token as a header, JSON as JSON, and an idempotency key when given', async () => {
    setAccessToken('tok');
    fetchMock.mockResolvedValue(json({ ok: true }));
    await api('/accounting/receipts', {
      method: 'POST',
      body: { a: 1 },
      idempotencyKey: 'web-123',
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('/accounting/receipts');
    expect(init.headers).toMatchObject({
      authorization: 'Bearer tok',
      'content-type': 'application/json',
      'idempotency-key': 'web-123',
    });
    expect(init.body).toBe('{"a":1}');
    expect(init.credentials).toBe('include');
  });

  it('puts query values in the address and leaves empty ones out', async () => {
    fetchMock.mockResolvedValue(json({}));
    await api('/accounting/invoices', {
      query: { status: 'paid', from: '', to: undefined, limit: 20, active: false },
    });
    const url = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(Object.fromEntries(url.searchParams)).toEqual({
      status: 'paid',
      limit: '20',
      active: 'false',
    });
  });

  it('turns a problem response into an ApiError with its code, message and field problems', async () => {
    fetchMock.mockResolvedValue(
      problem(422, 'VALIDATION_FAILED', 'The request has invalid fields', {
        errors: [{ path: 'phone', message: 'Enter a valid phone number', code: 'invalid_string' }],
        requestId: 'req-9',
      }),
    );
    const e = (await api('/x', { anonymous: true }).catch((x) => x)) as ApiError;
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({
      status: 422,
      code: 'VALIDATION_FAILED',
      message: 'The request has invalid fields',
      requestId: 'req-9',
    });
    expect(e.field('phone')).toBe('Enter a valid phone number');
    expect(e.field('email')).toBeUndefined();
  });

  it('says something kind for a failure that is not JSON at all', async () => {
    fetchMock.mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 502 }));
    const e = (await api('/x', { anonymous: true }).catch((x) => x)) as ApiError;
    expect(e).toMatchObject({ status: 502, code: 'HTTP_502' });
    expect(e.message).toContain('Nothing was lost');
  });

  it('on a 401 it refreshes once and repeats the request with the new token', async () => {
    setAccessToken('old');
    fetchMock.mockImplementation(async (u: string, init: RequestInit) => {
      if (String(u).includes('/auth/refresh')) return json({ accessToken: 'new', expiresIn: 900 });
      return (init.headers as Record<string, string>).authorization === 'Bearer new'
        ? json({ fine: true })
        : problem(401, 'UNAUTHENTICATED', 'Sign in');
    });
    expect(await api('/me')).toEqual({ fine: true });
    expect(calls('/auth/refresh')).toHaveLength(1);
    expect(getAccessToken()).toBe('new');
  });

  it('many requests failing together share ONE refresh: the API treats a reused refresh token as theft', async () => {
    setAccessToken('old');
    let release!: (r: Response) => void;
    fetchMock.mockImplementation((u: string, init: RequestInit) => {
      if (String(u).includes('/auth/refresh')) return new Promise<Response>((r) => (release = r));
      return Promise.resolve(
        (init.headers as Record<string, string>).authorization === 'Bearer new'
          ? json({ ok: 1 })
          : problem(401, 'UNAUTHENTICATED', 'Sign in'),
      );
    });
    const all = Promise.all([api('/a'), api('/b'), api('/c'), api('/d')]);
    await vi.waitFor(() => expect(calls('/auth/refresh')).toHaveLength(1));
    release(json({ accessToken: 'new', expiresIn: 900 }));
    await all;
    expect(calls('/auth/refresh')).toHaveLength(1);
  });

  it('a result from a second ago is reused rather than asking again', async () => {
    fetchMock.mockResolvedValue(json({ accessToken: 't1', expiresIn: 900 }));
    expect(await refreshSession()).toBe('t1');
    expect(await refreshSession()).toBe('t1');
    expect(calls('/auth/refresh')).toHaveLength(1);
  });

  it('if the refresh fails the person is signed out, and the error still reaches the caller', async () => {
    setAccessToken('old');
    const lost = vi.fn();
    setSessionLostHandler(lost);
    fetchMock.mockImplementation(async (u: string) =>
      String(u).includes('/auth/refresh')
        ? problem(401, 'UNAUTHENTICATED', 'Sign in')
        : problem(401, 'UNAUTHENTICATED', 'Sign in'),
    );
    await expect(api('/me')).rejects.toMatchObject({ status: 401 });
    expect(lost).toHaveBeenCalledOnce();
    expect(getAccessToken()).toBeNull();
  });

  it('a server error during renewal is retried, not treated as signed out [SEC-03]', async () => {
    vi.useFakeTimers();
    try {
      let n = 0;
      fetchMock.mockImplementation(async () =>
        ++n === 1
          ? new Response('down', { status: 503 })
          : json({ accessToken: 'ok', expiresIn: 900 }),
      );
      const p = refreshSession();
      await vi.advanceTimersByTimeAsync(1000);
      expect(await p).toBe('ok');
      expect(calls('/auth/refresh')).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a renewal that keeps failing with server errors does not sign the person out [SEC-03]', async () => {
    vi.useFakeTimers();
    try {
      setAccessToken('old');
      const lost = vi.fn();
      setSessionLostHandler(lost);
      fetchMock.mockImplementation(async (u: string) =>
        String(u).includes('/auth/refresh')
          ? new Response('down', { status: 502 })
          : problem(401, 'UNAUTHENTICATED', 'Sign in'),
      );
      const p = api('/me').catch((e) => e);
      await vi.advanceTimersByTimeAsync(5000);
      await p;
      expect(calls('/auth/refresh')).toHaveLength(4);
      expect(lost).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('anonymous calls (sign-in) never try to refresh and send no token', async () => {
    setAccessToken('tok');
    fetchMock.mockResolvedValue(problem(401, 'INVALID_CREDENTIALS', 'Not correct'));
    await expect(
      api('/auth/login', { method: 'POST', body: {}, anonymous: true }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(calls('/auth/refresh')).toHaveLength(0);
    expect(
      (fetchMock.mock.calls[0]![1].headers as Record<string, string>).authorization,
    ).toBeUndefined();
  });

  it('a 204 is nothing, not a parse error', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    expect(await api('/x', { method: 'DELETE', anonymous: true })).toBeUndefined();
  });

  it('a refusal such as 403 is not retried by refreshing', async () => {
    setAccessToken('tok');
    fetchMock.mockResolvedValue(problem(403, 'FORBIDDEN', 'No'));
    await expect(api('/x')).rejects.toMatchObject({ status: 403 });
    expect(calls('/auth/refresh')).toHaveLength(0);
  });
});

describe('what a 401 means', () => {
  it('a wrong two-step code or password is shown to the person and never signs them out', async () => {
    setAccessToken('tok');
    const lost = vi.fn();
    setSessionLostHandler(lost);
    fetchMock.mockResolvedValue(problem(401, 'INVALID_MFA_CODE', 'That code is not correct'));
    await expect(
      api('/me/2fa/confirm', { method: 'POST', body: { code: '000000' } }),
    ).rejects.toMatchObject({ status: 401, code: 'INVALID_MFA_CODE' });
    expect(calls('/auth/refresh')).toHaveLength(0); // no pointless refresh
    expect(lost).not.toHaveBeenCalled();
    expect(getAccessToken()).toBe('tok');
  });

  it('a session renewed a moment ago by another tab is retried, and then works', async () => {
    vi.useFakeTimers();
    try {
      let n = 0;
      fetchMock.mockImplementation(async () =>
        ++n === 1
          ? problem(409, 'REFRESH_RACE', 'Session was just renewed. Retry')
          : json({ accessToken: 'fresh', expiresIn: 900 }),
      );
      const p = refreshSession();
      await vi.advanceTimersByTimeAsync(800);
      expect(await p).toBe('fresh');
      expect(calls('/auth/refresh')).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
