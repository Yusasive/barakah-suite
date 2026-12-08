import { Controller, Get, Inject } from '@nestjs/common';
import { DomainError } from '../common/domain-error.js';
import { currentContext } from '../common/request-context.js';
import { DbService } from '../db/db.service.js';
import { AllowWhenPaused, AllowWithoutTwoFactor, TenantMember } from './require.decorators.js';
import { EntitlementsService } from './entitlements.service.js';

@Controller('me')
@AllowWhenPaused()
export class AccessController {
  constructor(
    @Inject(EntitlementsService) private readonly entitlements: EntitlementsService,
    @Inject(DbService) private readonly db: DbService,
  ) {}

  @Get('access')
  @TenantMember()
  @AllowWithoutTwoFactor()
  async access() {
    const c = currentContext();
    if (!c?.tenantId || !c.userId || !c.permissions)
      throw new DomainError('NO_COMPANY_SELECTED', 403, 'Choose a company to continue');
    const { plan, role, company } = await this.db.forTenant(c.tenantId, async (tx) => {
      const plan = await this.entitlements.snapshotInTx(tx);
      const role = c.roleId
        ? (await tx.query(`SELECT key, name FROM roles WHERE id=$1`, [c.roleId])).rows[0]
        : undefined;
      const company = (await tx.query(`SELECT name FROM tenants LIMIT 1`)).rows[0];
      return { plan, role, company };
    });
    return {
      company: { id: c.tenantId, name: company?.name as string },
      role: role ? { key: role.key as string, name: role.name as string } : null,
      permissions: [...c.permissions].sort(),
      branchScope: c.branchScope,
      plan: {
        key: plan.planKey,
        modules: [...plan.modules].sort(),
        features: plan.features,
        userLimit: plan.userLimit,
      },
      subscription: {
        status: plan.state?.status ?? null,
        // a support session can never change anything, so the app shows it as read-only (SEC-06)
        readOnly: plan.readOnly || !!c.support,
        paused: plan.paused,
        daysLeft: plan.state?.daysLeft ?? null,
        graceEndsAt: plan.state?.graceEndsAt ?? null,
      },
      support: c.support ?? null,
      twoFactorRequired: c.twoFactorMissing === true,
      // FEAT-08: the app shows a sign-in-method screen, and signs people out after the idle limit
      signInMethodRequired: c.signInBlocked ?? null,
      sessionIdleMinutes: c.support ? null : (c.sessionIdleMinutes ?? null),
    };
  }
}
