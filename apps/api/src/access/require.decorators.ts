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
