import { describe, expect, it } from 'vitest';
import {
  AREAS,
  DEFAULT_ROLE_KEYS,
  PERMISSION_CATALOGUE,
  catalogueTree,
  defaultRolePermissions,
  expandPermissions,
  isPermission,
  isValidGrant,
} from './permissions.js';

const has = (role: (typeof DEFAULT_ROLE_KEYS)[number], p: string) =>
  defaultRolePermissions(role).includes(p);

describe('catalogue', () => {
  it('is sorted, unique and follows module:resource:action', () => {
    expect(new Set(PERMISSION_CATALOGUE).size).toBe(PERMISSION_CATALOGUE.length);
    expect([...PERMISSION_CATALOGUE]).toEqual([...PERMISSION_CATALOGUE].sort());
    PERMISSION_CATALOGUE.forEach((p) =>
      expect(p).toMatch(/^[a-z_]+:[a-z_]+:(read|create|edit|delete|approve|export)$/),
    );
  });
  it('covers every module in the plan', () => {
    const modules = new Set(PERMISSION_CATALOGUE.map((p) => p.split(':')[0]));
    for (const m of [
      'accounting',
      'inventory',
      'hr',
      'payroll',
      'crm',
      'assets',
      'projects',
      'islamic',
      'funding',
      'reports',
      'org',
      'billing',
      'dashboard',
    ])
      expect(modules, m).toContain(m);
  });
  it('the tree used by the role editor lists the same permissions', () => {
    const fromTree = catalogueTree().flatMap((m) =>
      m.resources.flatMap((r) => r.actions.map((a) => `${m.module}:${r.resource}:${a}`)),
    );
    expect(new Set(fromTree).size).toBe(new Set(PERMISSION_CATALOGUE).size);
  });
});

describe('default roles follow the PRD matrix', () => {
  it('the owner holds every permission', () => {
    expect(defaultRolePermissions('owner')).toEqual([...PERMISSION_CATALOGUE]);
  });
  it('read-only can view everywhere it should and change nothing', () => {
    const p = defaultRolePermissions('read_only');
    expect(p.length).toBeGreaterThan(20);
    // the one thing they do: their own HR self-service (clock in, ask for leave, their own appraisal)
    p.filter((k) => !k.startsWith('hr:self:')).forEach((k) => expect(k).toMatch(/:(read|export)$/));
    expect(has('read_only', 'accounting:invoice:read')).toBe(true);
    expect(has('read_only', 'accounting:invoice:export')).toBe(false); // only Reports carries X for read-only
    expect(has('read_only', 'reports:report:export')).toBe(true);
    expect(has('read_only', 'org:settings:read')).toBe(false);
    expect(has('read_only', 'org:audit_log:read')).toBe(false);
  });
  it.each([
    ['accountant', 'accounting:invoice:approve', true],
    ['accountant', 'accounting:invoice:delete', false],
    ['accountant', 'payroll:run:read', true],
    ['accountant', 'payroll:run:create', false],
    ['accountant', 'org:user:read', false],
    ['payroll_officer', 'payroll:run:approve', true],
    ['payroll_officer', 'hr:employee:read', true],
    ['payroll_officer', 'hr:employee:create', false],
    ['payroll_officer', 'accounting:invoice:read', false],
    ['store_officer', 'inventory:stock_entry:approve', true],
    ['store_officer', 'accounting:invoice:read', true],
    ['store_officer', 'accounting:invoice:create', false],
    ['sales', 'accounting:invoice:create', true],
    ['sales', 'accounting:invoice:approve', false],
    ['sales', 'accounting:bill:read', false],
    ['sales', 'crm:lead:export', true],
    ['hr_officer', 'hr:leave:approve', true],
    ['hr_officer', 'payroll:run:read', true],
    ['hr_officer', 'payroll:run:approve', false],
    ['project_manager', 'projects:project:approve', true],
    ['project_manager', 'accounting:bill:create', true],
    ['project_manager', 'accounting:bill:approve', false],
    ['foundation_admin', 'islamic:fund:delete', true],
    ['foundation_admin', 'islamic:disbursement:approve', true],
    ['foundation_admin', 'accounting:invoice:read', true],
    ['foundation_admin', 'accounting:invoice:create', false],
    ['admin', 'org:user:create', true],
    ['hr_officer', 'org:user:create', true],
    ['hr_officer', 'org:role:create', false],
    ['hr_officer', 'hr:recruitment:approve', true],
    ['hr_officer', 'hr:appraisal:approve', true],
    ['payroll_officer', 'hr:recruitment:read', false],
    ['read_only', 'hr:appraisal:read', false],
    ['sales', 'hr:self:create', true],
    ['read_only', 'hr:self:create', true],
    ['admin', 'org:user:delete', false],
    ['admin', 'billing:subscription:read', true],
    ['admin', 'billing:subscription:edit', false],
  ] as const)('%s %s = %s', (role, perm, expected) => {
    expect(isPermission(perm)).toBe(true);
    expect(has(role, perm)).toBe(expected);
  });
  it('every default grant is a real permission, and nobody outside the owner and admin touches users, roles, settings or audit (HR may add people)', () => {
    for (const role of DEFAULT_ROLE_KEYS) {
      defaultRolePermissions(role).forEach((p) => expect(isPermission(p)).toBe(true));
      if (!['owner', 'admin'].includes(role)) {
        defaultRolePermissions(role).forEach((p) =>
          expect(p).not.toMatch(
            role === 'hr_officer'
              ? /^(org:(role|settings|branch|audit_log)|org:user:(delete|approve)|billing):/
              : /^(org:(user|role|settings|branch|audit_log)|billing):/,
          ),
        );
      }
    }
  });
  it('the matrix has a column for every role and a row for every area', () => {
    for (const role of DEFAULT_ROLE_KEYS) expect(() => defaultRolePermissions(role)).not.toThrow();
    expect(Object.keys(AREAS).length).toBe(22);
  });
});

describe('wildcards', () => {
  it('expand to the real permissions they match', () => {
    const e = expandPermissions(['accounting:*:read']);
    expect(e.has('accounting:invoice:read')).toBe(true);
    expect(e.has('accounting:invoice:create')).toBe(false);
    expect(e.has('hr:employee:read')).toBe(false);
    expect([...e].every((p) => p.startsWith('accounting:') && p.endsWith(':read'))).toBe(true);
    expect(expandPermissions(['*:*:*']).size).toBe(PERMISSION_CATALOGUE.length);
  });
  it('unknown permissions are ignored and invalid grants are detected', () => {
    expect(expandPermissions(['made:up:thing']).size).toBe(0);
    expect(isValidGrant('accounting:invoice:create')).toBe(true);
    expect(isValidGrant('accounting:*:read')).toBe(true);
    expect(isValidGrant('nothing:*:read')).toBe(false);
    expect(isValidGrant('accounting:invoice')).toBe(false);
    expect(isValidGrant('Accounting:Invoice:Create')).toBe(false);
    expect(isValidGrant('accounting:invoice:create; drop')).toBe(false);
  });
});
