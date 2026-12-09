import { defineConfig, devices } from '@playwright/test';

const API = 'http://localhost:3100';
const WEB = 'http://localhost:3101';
const SITE = 'http://localhost:3102';
const ADMIN = 'http://localhost:3103';
export const MAIL_FILE = new URL('./e2e/.tmp/mail.jsonl', import.meta.url).pathname;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  // In CI a test that fails is tried once more, so a one-off hiccup on a shared runner does not fail main.
  // A test that only passes on its retry is still reported as "flaky", so it stays visible.
  retries: process.env.CI ? 1 : 0,
  timeout: 180_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  globalSetup: './e2e/global-setup.ts',
  // Reduced motion: the design switches animation off for it, so accessibility scans never catch a fade half way through.
  use: {
    baseURL: WEB,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    reducedMotion: 'reduce',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      // The database is prepared first, then the API starts against it (servers start before global setup runs).
      command: 'pnpm --filter @barakah/api e2e:db && pnpm --filter @barakah/api start',
      url: `${API}/health/ready`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        PORT: '3100',
        NODE_ENV: 'development',
        APP_BASE_URL: WEB,
        SITE_BASE_URL: SITE,
        DATABASE_APP_URL: 'postgres://barakah_app:app_dev@localhost:5440/barakah_e2e',
        DATABASE_WORKER_URL: 'postgres://barakah_worker:worker_dev@localhost:5440/barakah_e2e',
        DATABASE_MIGRATOR_URL:
          'postgres://barakah_migrator:migrator_dev@localhost:5440/barakah_e2e',
        EMAIL_TRANSPORT: 'file',
        EMAIL_FILE: MAIL_FILE,
        PAYMENT_PROVIDER: 'fake',
        RATE_LIMIT_SCALE: '1000',
        RATE_LIMIT_PREFIX: `rl:e2e:${Date.now()}:`,
        LOG_LEVEL: 'warn',
        JOBS_ENABLED: 'true', // the in-process queue pollers, so notifications and e-mail are produced as they would be live
        // Everything the API needs, so the run does not depend on a developer's own .env file (CI has none).
        DATABASE_PLATFORM_URL:
          'postgres://barakah_platform:platform_dev@localhost:5440/barakah_e2e',
        REDIS_URL: 'redis://localhost:6390',
        JWT_SECRET: 'e2e-only-secret-e2e-only-secret-0123456789',
        TOTP_ENC_KEY: 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
        // The staff (admin console) realm: its own signing key, and the one browser origin allowed to use its cookie.
        PLATFORM_JWT_SECRET: 'e2e-platform-secret-e2e-platform-secret-0123',
        ADMIN_BASE_URL: ADMIN,
        // the console's idle sign-out, shortened so a test can watch it happen (the console reads it from the API)
        ADMIN_IDLE_SECONDS: '14',
      },
    },
    {
      command: 'pnpm exec next build && pnpm exec next start -p 3101',
      url: `${WEB}/login`,
      reuseExistingServer: false,
      timeout: 420_000,
      env: { NEXT_PUBLIC_API_URL: API, NEXT_DIST_DIR: '.next-e2e' },
    },
    {
      // The public site, built against the same API (its pricing page reads the live plans).
      command: 'pnpm --filter @barakah/site build && pnpm --filter @barakah/site start -p 3102',
      url: `${SITE}/pricing`,
      reuseExistingServer: false,
      timeout: 420_000,
      env: {
        NEXT_PUBLIC_API_URL: API,
        NEXT_PUBLIC_APP_URL: WEB,
        NEXT_PUBLIC_SITE_URL: SITE,
        API_URL: API,
        NEXT_DIST_DIR: '.next-e2e',
      },
    },
    {
      // The admin console. Its idle sign-out comes from the API's ADMIN_IDLE_SECONDS above.
      command: 'pnpm --filter @barakah/admin build && pnpm --filter @barakah/admin start -p 3103',
      url: `${ADMIN}/login`,
      reuseExistingServer: false,
      timeout: 420_000,
      env: {
        NEXT_PUBLIC_API_URL: API,
        NEXT_PUBLIC_ADMIN_SHOW_UPCOMING: 'true',
        NEXT_DIST_DIR: '.next-e2e',
      },
    },
  ],
});
