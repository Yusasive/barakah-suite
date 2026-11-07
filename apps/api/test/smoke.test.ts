import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { url } from './helpers.js';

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
      env: {
        ...process.env,
        PORT: String(port),
        LOG_LEVEL: 'silent',
        DATABASE_APP_URL: url('barakah_app', 'app_dev'),
      },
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
    } finally {
      child.kill('SIGTERM');
    }
  }, 30000);
});
