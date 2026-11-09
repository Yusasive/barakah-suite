import { Controller, Get, Inject } from '@nestjs/common';
import { DomainError } from '../common/domain-error.js';
import { currentContext } from '../common/request-context.js';
import { DbService } from '../db/db.service.js';
import { TenantMember } from './require.decorators.js';
import { EntitlementsService } from './entitlements.service.js';

/**
 * What the signed-in person can do in the current company: the facts the web app builds its navigation and buttons from.
 * Showing or hiding a button is only a courtesy; the API still checks every request itself.
 */
@Controller('me')
export class AccessController {
  constructor(
    @Inject(EntitlementsService) private readonly entitlements: EntitlementsService,
    @Inject(DbService) private readonly db: DbService,
  ) {}

  @Get('access')
  @TenantMember()
  async access() {
    const c = currentContext();
    if (!c?.tenantId || !c.userId || !c.permissions)
      throw new DomainError('NO_COMPANY_SELECTED', 403, 'Choose a company to continue');
    const plan = await this.entitlements.snapshot(c.tenantId);
    const role = c.roleId
      ? await this.db.forTenant(
          c.tenantId,
          async (tx) =>
            (await tx.query(`SELECT key, name FROM roles WHERE id=$1`, [c.roleId])).rows[0],
        )
      : undefined;
    const company = await this.db.forTenant(
      c.tenantId,
      async (tx) => (await tx.query(`SELECT name FROM tenants LIMIT 1`)).rows[0],
    );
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
        readOnly: plan.readOnly,
        daysLeft: plan.state?.daysLeft ?? null,
        graceEndsAt: plan.state?.graceEndsAt ?? null,
      },
    };
  }
}
