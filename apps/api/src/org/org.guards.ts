import { expandPermissions } from '@barakah/contracts';
import { DomainError } from '../common/domain-error.js';
import { currentContext } from '../common/request-context.js';

export function actor() {
  const c = currentContext();
  if (!c?.userId || !c.tenantId)
    throw new DomainError('UNAUTHENTICATED', 401, 'Sign in to continue');
  return {
    userId: c.userId,
    tenantId: c.tenantId,
    membershipId: c.membershipId,
    roleId: c.roleId,
    roleKey: c.roleKey,
    branchScope: c.branchScope,
    permissions: c.permissions ?? new Set<string>(),
  };
}

/**
 * You can only give away what you hold. Without this an Admin who may edit roles could create a role with every
 * permission and assign it to themselves. Wildcards are expanded first, so 'accounting:*:*' cannot hide a grant.
 */
export function assertCanGrant(held: ReadonlySet<string>, grants: Iterable<string>): void {
  const wanted = expandPermissions(grants);
  const over = [...wanted].filter((p) => !held.has(p));
  if (over.length) {
    throw new DomainError(
      'PRIVILEGE_ESCALATION',
      403,
      'You cannot grant permissions you do not have yourself',
      [
        {
          path: 'permissions',
          message: `Not yours to grant: ${over.slice(0, 5).join(', ')}${over.length > 5 ? ` and ${over.length - 5} more` : ''}`,
          code: 'PRIVILEGE_ESCALATION',
        },
      ],
    );
  }
}

export const slug = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'role';
