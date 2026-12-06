import { describe, expect, it } from 'vitest';
import { clearRefreshCookie, setRefreshCookie } from '../src/auth/cookies.js';
import { loadEnv } from '../src/config/env.js';
import { testEnv } from './helpers.js';

// SEC-11: signing out clears the cookie with the same attributes it was set with, or a cross-site browser keeps it.
function fakeResponse() {
  const calls: Array<{ kind: 'set' | 'clear'; options: Record<string, unknown> }> = [];
  const res = {
    cookie: (_n: string, _v: string, options: Record<string, unknown>) =>
      calls.push({ kind: 'set', options }),
    clearCookie: (_n: string, options: Record<string, unknown>) =>
      calls.push({ kind: 'clear', options }),
  };
  return { res: res as never, calls };
}

describe('the business sign-in cookie [SEC-11]', () => {
  it('is cleared with the attributes it was set with, for cross-site hosting too', () => {
    for (const sameSite of ['strict', 'none'] as const) {
      const env = loadEnv(testEnv({ COOKIE_SAMESITE: sameSite }));
      const { res, calls } = fakeResponse();
      setRefreshCookie(res, 'token', env);
      clearRefreshCookie(res, env);
      const { maxAge: _ignored, ...setWithoutAge } = calls[0]!.options;
      expect(calls[1]!.options).toEqual(setWithoutAge);
      if (sameSite === 'none')
        expect(calls[1]!.options).toMatchObject({ sameSite: 'none', secure: true });
    }
  });
});
