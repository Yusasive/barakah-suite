import { DomainError } from '../../common/domain-error.js';

/**
 * What each kind of staff member may do on the Companies screen, in one table, so "who can do what" is read in one place and the
 * rule is the same wherever it is checked. A route asks for ONE named permission; it never tests a role name.
 */
export const PERMISSIONS = [
  /** See the list of businesses and one business's basic profile. */
  'companies:read',
  /** See the people in a business: names, e-mails, last sign-in. */
  'companies:people',
  /** See a business's invoices and payments. */
  'companies:billing',
  /** See what happened in a business (its audit log) and whether its e-mails arrived. */
  'companies:activity',
  /** Suspend or reinstate a business. */
  'companies:status',
  /** Ask for a business to be closed (needs a second person's approval). */
  'companies:close',
  /** Extend a trial, change a plan, grant a free period, cancel, reactivate, record an offline payment. */
  'subscriptions:manage',
  /** Resend e-mails, unlock a person, sign a person out everywhere. */
  'support:act',
  /** Ask for a person's two-step check to be reset (needs a second person's approval). */
  'support:reset2fa',
  /** Notes, tags, follow-ups and who looks after a business. */
  'notes:write',
  /** Send a message to the owners of several businesses at once. */
  'bulk:email',
  /** Decide another person's request. */
  'approvals:decide',
  /** Review identity verification. */
  'kyc:review',
  /** See partners and what they are owed. */
  'partners:read',
  /** Review financing applications, record facilities/repayments, and resolve disputes. */
  'funding:review',
  /** Secondary four-eyes approval for manual AFCR compliance overrides. */
  'funding:approve_override',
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
  ]),
  finance: new Set<Permission>([
    'companies:read',
    'companies:billing',
    'subscriptions:manage',
    'notes:write',
    'partners:read',
    'funding:review',
  ]),
  kyc_reviewer: new Set<Permission>(['companies:read', 'kyc:review', 'notes:write']),
};

export const staffCan = (role: string, p: Permission): boolean =>
  ROLE_PERMISSIONS[role]?.has(p) ?? false;

/** Throws the standard "not allowed" answer. Used at the top of every route that needs a permission. */
export function need(staff: { role: string }, p: Permission): void {
  if (!staffCan(staff.role, p))
    throw new DomainError('FORBIDDEN', 403, 'Your role is not allowed to do that');
}

/** What a role may do, for the console to show or hide a button. The server still checks every request. */
export const permissionsOf = (role: string): Permission[] =>
  PERMISSIONS.filter((p) => staffCan(role, p));
