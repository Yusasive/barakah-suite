import { DomainError } from '../../common/domain-error.js';

export const PERMISSIONS = [
  'companies:read',

  'companies:people',

  'companies:billing',

  'companies:activity',

  'companies:status',

  'companies:close',

  'subscriptions:manage',

  'support:act',

  'support:reset2fa',

  'notes:write',

  'bulk:email',

  'approvals:decide',

  'kyc:review',

  'vendors:manage',

  'partners:read',

  'partners:manage',

  'funding:review',

  'funding:approve',

  'funding:approve_override',

  'plans:manage',

  'finance:read',

  'agents:manage',

  'support:tickets',

  'broadcasts:send',

  'settings:manage',

  'audit:read',

  'system:read',

  'system:manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL = new Set<Permission>(PERMISSIONS);

export const ROLE_PERMISSIONS: Record<string, ReadonlySet<Permission>> = {
  super_admin: ALL,
  support: new Set<Permission>([
    'companies:read',
    'companies:people',
    'companies:activity',
    'companies:status',
    'companies:close',
    'support:act',
    'support:reset2fa',
    'notes:write',
    'bulk:email',
    'support:tickets',
    'broadcasts:send',
    'partners:read',
  ]),
  finance: new Set<Permission>([
    'companies:read',
    'companies:billing',
    'subscriptions:manage',
    'plans:manage',
    'funding:review',
    'funding:approve',
    'notes:write',
    'partners:read',
    'partners:manage',
    'finance:read',
    'agents:manage',
  ]),
  kyc_reviewer: new Set<Permission>([
    'companies:read',
    'kyc:review',
    'vendors:manage',
    'funding:review',
    'partners:read',
    'notes:write',
  ]),
};

export const staffCan = (role: string, p: Permission, permissions?: readonly string[]): boolean =>
  permissions ? permissions.includes(p) : (ROLE_PERMISSIONS[role]?.has(p) ?? false);

export function need(
  staff: { role: string; permissions?: readonly string[] },
  p: Permission,
): void {
  if (!staffCan(staff.role, p, staff.permissions))
    throw new DomainError('FORBIDDEN', 403, 'Your role is not allowed to do that');
}

export const permissionsOf = (role: string, permissions?: readonly string[]): Permission[] =>
  PERMISSIONS.filter((p) => staffCan(role, p, permissions));
