import { SetMetadata } from '@nestjs/common';
import type { Action } from '@barakah/contracts';

export const PERMISSIONS_KEY = 'requiredPermissions';
export const MODULE_KEY = 'requiredModule';
export const AUTHENTICATED_ONLY = 'authenticatedOnly';
export const TENANT_MEMBER = 'tenantMember';
export const ALLOW_READ_ONLY = 'allowReadOnly';

export const RequirePermission = (...permissions: string[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

export const RequireModule = (module: string) => SetMetadata(MODULE_KEY, module);

export const AuthenticatedOnly = () => SetMetadata(AUTHENTICATED_ONLY, true);

export type { Action };

export const TenantMember = () => SetMetadata(TENANT_MEMBER, true);

export const AllowWhenReadOnly = () => SetMetadata(ALLOW_READ_ONLY, true);

export const ALLOW_WHEN_PAUSED = 'allowWhenPaused';
/** Reachable while a lapsed paid plan has access paused: billing, the session, support and the data export. */
export const AllowWhenPaused = () => SetMetadata(ALLOW_WHEN_PAUSED, true);

export const API_KEY_SCOPE = 'apiKeyScope';
/** Reachable with a business's API key holding this scope (FEAT-05). Routes without it refuse API keys. */
export const ApiKeyScope = (scope: string) => SetMetadata(API_KEY_SCOPE, scope);

export const ALLOW_WITHOUT_TWO_FACTOR = 'allowWithoutTwoFactor';
/** Reachable by a member who still has to set up the two-step sign-in their business requires (SEC-09). */
export const AllowWithoutTwoFactor = () => SetMetadata(ALLOW_WITHOUT_TWO_FACTOR, true);
