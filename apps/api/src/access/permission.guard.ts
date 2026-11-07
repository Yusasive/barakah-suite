import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DomainError } from '../common/domain-error.js';
import { IS_PUBLIC } from '../common/public.decorator.js';
import { currentContext } from '../common/request-context.js';
import { AccessService } from './access.service.js';
import { EntitlementsService } from './entitlements.service.js';
import {
  AUTHENTICATED_ONLY,
  MODULE_KEY,
  PERMISSIONS_KEY,
  TENANT_MEMBER,
} from './require.decorators.js';

/**
 * Evaluation order (TRD 7.5): the AuthGuard has already proved who you are. Then, in order:
 * a company is selected, it is active, your membership is active, the module is in the plan, you hold the permission.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(EntitlementsService) private readonly entitlements: EntitlementsService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    if (this.reflector.getAllAndOverride<boolean>(AUTHENTICATED_ONLY, targets)) return true;

    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, targets) ?? [];
    const memberOnly = this.reflector.getAllAndOverride<boolean>(TENANT_MEMBER, targets) === true;
    if (required.length === 0 && !memberOnly) {
      // A route that declares nothing is a programming error. The route test also catches this before release.
      throw new DomainError('ROUTE_NOT_DECLARED', 500, 'This route has no declared permission');
    }
    const rc = currentContext();
    if (!rc?.userId) throw new DomainError('UNAUTHENTICATED', 401, 'Sign in to continue');
    if (!rc.tenantId)
      throw new DomainError('NO_COMPANY_SELECTED', 403, 'Choose a company to continue');

    const a = await this.access.resolve(rc.userId, rc.tenantId);
    if (!a || a.membershipStatus !== 'active')
      throw new DomainError('FORBIDDEN', 403, 'You do not have access to this company');
    if (a.tenantStatus !== 'active')
      throw new DomainError('TENANT_SUSPENDED', 403, 'This company is not active. Contact support');

    const module = this.reflector.getAllAndOverride<string | undefined>(MODULE_KEY, targets);
    if (module) {
      const modules = await this.entitlements.modulesFor(rc.tenantId);
      if (modules !== 'all' && !modules.has(module)) {
        throw new DomainError(
          'MODULE_NOT_IN_PLAN',
          402,
          'This feature is not included in your plan. Upgrade to use it',
        );
      }
    }
    const missing = required.filter((p) => !a.permissions.has(p));
    if (missing.length)
      throw new DomainError('FORBIDDEN', 403, 'You do not have permission to do this');

    Object.assign(rc, {
      roleKey: a.roleKey,
      roleId: a.roleId,
      membershipId: a.membershipId,
      branchScope: a.branchScope,
      permissions: a.permissions,
    });
    return true;
  }
}
