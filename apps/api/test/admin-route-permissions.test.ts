import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// SEC-13: every admin console route either checks a staff permission or is on this list, with the reason. A new
// route that does neither fails here, so a gap like SEC-01 (KYC routes open to every staff role) cannot come back.
const NO_PERMISSION_NEEDED: Record<string, string> = {
  'POST /admin/auth/login': 'signing in',
  'POST /admin/auth/mfa': 'signing in',
  'POST /admin/auth/invite':
    'accepting an invitation: the link itself is the proof, before any sign-in exists',
  'POST /admin/auth/invite/password': 'accepting an invitation: choosing the first password',
  'POST /admin/auth/invite/confirm':
    'accepting an invitation: confirming the authenticator, which signs them in',
  'POST /admin/auth/refresh': "renewing one's own session",
  'POST /admin/auth/logout': 'signing out',
  'GET /admin/me': "one's own profile",
  'GET /admin/auth/profile': "one's own profile",
  'PATCH /admin/auth/profile': "one's own profile",
  'PUT /admin/auth/avatar': "one's own picture",
  'DELETE /admin/auth/avatar': "one's own picture",
  'GET /admin/auth/avatar': "one's own picture",
  'POST /admin/auth/sessions/end-all': "one's own sessions",
  'POST /admin/auth/change-password': "one's own password",
  'GET /admin/overview': 'platform summary every staff member starts from (see SEC-14)',
  'GET /admin/companies/:id/activity': 'checked in the service: companies:activity',
  'POST /admin/companies/:id/approvals/:id/cancel':
    'checked in the service: the requester, or approvals:decide',
};

const dir = join(__dirname, '../src/platform/admin');
function routes() {
  const out: Array<{ route: string; checked: boolean }> = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.controller.ts'))) {
    const src = readFileSync(join(dir, f), 'utf8');
    const prefix = /@Controller\('([^']*)'\)/.exec(src)?.[1] ?? '';
    const re =
      /@(Get|Post|Patch|Put|Delete)\(([^)]*)\)([\s\S]*?)(?=\n {2}@(?:Get|Post|Patch|Put|Delete)\(|\n}\n)/g;
    for (const m of src.matchAll(re)) {
      const path = `/${prefix}/${m[2]!.replace(/'/g, '')}`.replace(/\/+/g, '/').replace(/\/$/, '');
      out.push({
        route: `${m[1]!.toUpperCase()} ${path}`,
        checked: /\bneed\(|\bstaffCan\(/.test(m[3]!),
      });
    }
  }
  return out;
}

describe('every admin route is guarded by a staff permission [SEC-13]', () => {
  it('finds the routes it is checking', () => {
    expect(routes().length).toBeGreaterThan(100);
  });

  it('each route checks a permission, or is listed here with the reason it does not', () => {
    const unguarded = routes()
      .filter((r) => !r.checked && !(r.route in NO_PERMISSION_NEEDED))
      .map((r) => r.route);
    expect(unguarded).toEqual([]);
  });

  it('the list holds no stale entries', () => {
    const all = new Set(routes().map((r) => r.route));
    expect(Object.keys(NO_PERMISSION_NEEDED).filter((r) => !all.has(r))).toEqual([]);
  });
});
