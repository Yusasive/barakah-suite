import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { testEnv } from './helpers.js';

describe('Google sign-in settings', () => {
  it('are optional, and a hosting dashboard leaving them empty means "off", not an invalid environment', () => {
    expect(loadEnv(testEnv()).GOOGLE_CLIENT_ID).toBeUndefined();
    const blank = loadEnv(
      testEnv({ GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', API_BASE_URL: '' }),
    );
    expect(blank.GOOGLE_CLIENT_ID).toBeUndefined();
    expect(blank.GOOGLE_CLIENT_SECRET).toBeUndefined();
    expect(blank.API_BASE_URL).toBe('http://localhost:3000');
  });

  it('turn on together, and refuse to start with only one of the pair', () => {
    const both = loadEnv(
      testEnv({
        GOOGLE_CLIENT_ID: 'abc123.apps.googleusercontent.com',
        GOOGLE_CLIENT_SECRET: 'GOCSPX-secretvalue',
      }),
    );
    expect(both.GOOGLE_CLIENT_ID).toBeTruthy();
    expect(() =>
      loadEnv(testEnv({ GOOGLE_CLIENT_ID: 'abc123.apps.googleusercontent.com' })),
    ).toThrow(/must be set together/);
  });
});
