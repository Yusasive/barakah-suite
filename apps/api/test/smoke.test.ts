import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { testEnv } from './helpers.js';

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

/**
 * Boots the real entrypoint (not the test harness) the way production does. This catches problems the in-process
 * tests cannot, such as dependency injection that only works under one transpiler.
 */
describe('real entrypoint', () => {
  it('starts, reports ready, and returns a proper problem for a bad route', async () => {
    const port = await freePort();
    const child = spawn('node', ['--import', 'tsx', 'src/main.ts'], {
      cwd: new URL('..', import.meta.url),
      env: { ...process.env, ...testEnv(), PORT: String(port) },
      stdio: 'ignore',
    });
    try {
      let ready: Response | undefined;
      for (let i = 0; i < 60 && !ready; i++) {
        try {
          ready = await fetch(`http://127.0.0.1:${port}/health/ready`);
        } catch {
          await new Promise((r) => setTimeout(r, 250));
        }
      }
      expect(ready?.status).toBe(200);
      const missing = await fetch(`http://127.0.0.1:${port}/nope`);
      expect(missing.status).toBe(404);
      expect(missing.headers.get('content-type')).toContain('application/problem+json');
      expect((await missing.json()).requestId).toBeTruthy();

      // The whole sign-up path under the production runner: every injected dependency must resolve.
      const email = `smoke${Date.now()}@example.ng`;
      const reg = await fetch(`http://127.0.0.1:${port}/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          businessName: 'Smoke Co',
          ownerName: 'Smoke Test',
          email,
          phone: '+234 803 000 0000',
          password: 'Harmattan-wind-2026',
        }),
      });
      expect(reg.status).toBe(201);
      const login = await fetch(`http://127.0.0.1:${port}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password: 'Harmattan-wind-2026' }),
      });
      expect(login.status).toBe(403); // e-mail not confirmed yet
      expect((await login.json()).code).toBe('EMAIL_NOT_VERIFIED');
      expect((await fetch(`http://127.0.0.1:${port}/me`)).status).toBe(401);
    } finally {
      child.kill('SIGTERM');
    }
  }, 30000);
});
