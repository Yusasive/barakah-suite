import { SetMetadata } from '@nestjs/common';
import type { Action } from '@barakah/contracts';

export const PERMISSIONS_KEY = 'requiredPermissions';
export const MODULE_KEY = 'requiredModule';
export const AUTHENTICATED_ONLY = 'authenticatedOnly';

/** Declares the permission(s) a route needs, all of them. Written module:resource:action. */
export const RequirePermission = (...permissions: string[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

/** The module must be in the company's plan, even for the Owner (PRD RBAC-005). */
export const RequireModule = (module: string) => SetMetadata(MODULE_KEY, module);

/** For routes any signed-in person may use, such as their own profile. A deliberate, visible choice. */
export const AuthenticatedOnly = () => SetMetadata(AUTHENTICATED_ONLY, true);

export type { Action };
