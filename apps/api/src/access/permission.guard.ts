import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DomainError } from '../common/domain-error.js';
import { IS_PUBLIC } from '../common/public.decorator.js';
import { currentContext } from '../common/request-context.js';
import { AccessService } from './access.service.js';
import { EntitlementsService } from './entitlements.service.js';
import { API_SCOPES, type ApiScope } from '../developer/scopes.js';
import {
  API_KEY_SCOPE,
  ALLOW_READ_ONLY,
  ALLOW_WHEN_PAUSED,
  ALLOW_WITHOUT_TWO_FACTOR,
  AUTHENTICATED_ONLY,
  MODULE_KEY,
  PERMISSIONS_KEY,
  TENANT_MEMBER,
} from './require.decorators.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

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

    const { access: a, entitlements: plan } = await this.access.resolveWithEntitlements(
      rc.userId,
      rc.tenantId,
    );
    if (!a || a.membershipStatus !== 'active')
      throw new DomainError('FORBIDDEN', 403, 'You do not have access to this company');
    // FEAT-05: an API key needs a plan with API access and the route's scope; it is not a sign-in, so the sign-in
    // rules below do not apply to it, but the permissions of the member who made it still do
    if (rc.apiKey) {
      if (!plan?.features.api_access)
        throw new DomainError(
          'API_ACCESS_NOT_IN_PLAN',
          402,
          'API access is included in Growth and Enterprise plans. Upgrade to use it',
        );
      const scope = this.reflector.getAllAndOverride<string>(API_KEY_SCOPE, targets);
      if (!scope || !rc.apiKey.scopes.includes(scope))
        throw new DomainError(
          'API_KEY_SCOPE_MISSING',
          403,
          `This API key is not allowed to ${API_SCOPES[scope as ApiScope]?.label.toLowerCase() ?? 'do this'}`,
        );
    }
    // a support session views as the owner and never signs in, so the member rule does not apply to it
    if (
      a.twoFactorMissing &&
      !rc.support &&
      !rc.apiKey &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_WITHOUT_TWO_FACTOR, targets)
    )
      throw new DomainError(
        'TWO_FACTOR_REQUIRED',
        403,
        'This company requires two-step check. Set it up in your profile to continue',
      );
    // FEAT-08: a business can allow only password or only Google sign-in. Sessions from before the method was
    // recorded carry none and are let through until they next sign in.
    const methodBlocked =
      a.allowedSignIn !== 'any' &&
      !!rc.signInMethod &&
      rc.signInMethod !== a.allowedSignIn &&
      !rc.support &&
      !rc.apiKey;
    if (
      methodBlocked &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_WITHOUT_TWO_FACTOR, targets)
    )
      throw new DomainError(
        'SIGN_IN_METHOD_NOT_ALLOWED',
        403,
        a.allowedSignIn === 'google'
          ? 'This company requires signing in with Google. Sign out and sign in with Google to continue'
          : 'This company requires signing in with a password. Sign out and sign in with your e-mail and password to continue',
      );
    if (a.tenantStatus !== 'active')
      throw new DomainError('TENANT_SUSPENDED', 403, 'This company is not active. Contact support');
    if (!plan) throw new DomainError('FORBIDDEN', 403, 'You do not have access to this company');

    const module = this.reflector.getAllAndOverride<string | undefined>(MODULE_KEY, targets);
    const method = ctx.switchToHttp().getRequest<{ method: string }>().method;
    // a lapsed paid plan: only billing and the few screens around it work until it is renewed or changed.
    // Barakah staff in a support session can still look, read-only, to help.
    if (
      plan.paused &&
      !rc.support &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_WHEN_PAUSED, targets)
    )
      throw new DomainError(
        'SUBSCRIPTION_PAUSED',
        402,
        'Your subscription has ended, so access is paused. Your records are kept. Renew, or choose another plan, in Plan and billing',
      );
    if (
      plan.readOnly &&
      !SAFE_METHODS.has(method) &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_READ_ONLY, targets)
    ) {
      throw new DomainError(
        'SUBSCRIPTION_READ_ONLY',
        402,
        plan.state?.status === 'trialing'
          ? 'Your trial has ended'
          : 'Your subscription has lapsed. You can view and export your data. Renew to add or change records',
      );
    }
    if (module) {
      const modules = plan.modules;
      if (!modules.has(module)) {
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

    // Enterprise Owner-only branch switcher: X-Branch-Id narrows the Owner's active branch scope.
    const req = ctx
      .switchToHttp()
      .getRequest<{ headers?: Record<string, string | string[] | undefined> }>();
    const rawBranch = req.headers?.['x-branch-id'];
    const requestedBranch = Array.isArray(rawBranch) ? rawBranch[0]?.trim() : rawBranch?.trim();
    let effectiveBranchScope: 'all' | string[] = a.branchScope;
    if (requestedBranch && !rc.apiKey) {
      if (a.roleKey !== 'owner') {
        throw new DomainError('FORBIDDEN', 403, 'Only the company owner can switch branches');
      }
      if (!plan.features.multi_branch) {
        throw new DomainError(
          'ENTERPRISE_PLAN_REQUIRED',
          402,
          'Branch switching is available on Enterprise plans only',
        );
      }
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestedBranch)) {
        effectiveBranchScope = [requestedBranch];
      }
    }

    Object.assign(rc, {
      roleKey: a.roleKey,
      roleId: a.roleId,
      membershipId: a.membershipId,
      branchScope: effectiveBranchScope,
      permissions: a.permissions,
      twoFactorMissing: a.twoFactorMissing && !rc.support,
      signInBlocked: methodBlocked ? a.allowedSignIn : undefined,
      sessionIdleMinutes: a.sessionIdleMinutes,
    });
    return true;
  }
}
