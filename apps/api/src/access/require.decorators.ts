import { SetMetadata } from '@nestjs/common';
import type { Action } from '@barakah/contracts';

export const PERMISSIONS_KEY = 'requiredPermissions';
export const MODULE_KEY = 'requiredModule';
export const AUTHENTICATED_ONLY = 'authenticatedOnly';
export const TENANT_MEMBER = 'tenantMember';
export const ALLOW_READ_ONLY = 'allowReadOnly';

/** Declares the permission(s) a route needs, all of them. Written module:resource:action. */
export const RequirePermission = (...permissions: string[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

/** The module must be in the company's plan, even for the Owner (PRD RBAC-005). */
export const RequireModule = (module: string) => SetMetadata(MODULE_KEY, module);

/** For routes any signed-in person may use, such as their own profile. A deliberate, visible choice. */
export const AuthenticatedOnly = () => SetMetadata(AUTHENTICATED_ONLY, true);

export type { Action };

/**
 * For routes any active member of the company may call, where the finer rules depend on the record itself
 * (an approval inbox, a document's history). The guard still resolves the company, the membership and the person's
 * permissions, and the service applies the per-record rules.
 */
export const TenantMember = () => SetMetadata(TENANT_MEMBER, true);

/**
 * Routes that must keep working when the subscription has lapsed and the company is read-only: paying, reading billing,
 * marking notifications read. Everything else that changes data is refused until the company pays (PRD BILL-009).
 */
export const AllowWhenReadOnly = () => SetMetadata(ALLOW_READ_ONLY, true);
