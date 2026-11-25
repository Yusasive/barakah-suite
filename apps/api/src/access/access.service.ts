import { Inject, Injectable } from '@nestjs/common';
import { expandPermissions, PERMISSION_CATALOGUE } from '@barakah/contracts';
import { DbService, type Tx } from '../db/db.service.js';
import { EntitlementsService, type Entitlements } from './entitlements.service.js';

export interface Access {
  membershipId: string;
  roleId: string;
  roleKey: string;
  roleName?: string;
  tenantName?: string;
  permissions: ReadonlySet<string>;
  /** 'all' or the branch ids this person is limited to (PRD RBAC-006). */
  branchScope: 'all' | string[];
  tenantStatus: string;
  membershipStatus: string;
}

/** Works out what a person may do in a company. Read fresh on every request, so changes apply at once. */
@Injectable()
export class AccessService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(EntitlementsService) private readonly entitlements: EntitlementsService,
  ) {}

  async resolve(userId: string, tenantId: string): Promise<Access | undefined> {
    return this.db.forTenant(tenantId, (tx) => this.resolveInTx(tx, userId, tenantId), { userId });
  }

  /** Resolves membership permissions and plan entitlements inside one transaction (used by PermissionGuard and /me/access). */
  async resolveWithEntitlements(
    userId: string,
    tenantId: string,
  ): Promise<{ access: Access | undefined; entitlements: Entitlements | undefined }> {
    return this.db.forTenant(
      tenantId,
      async (tx) => {
        const access = await this.resolveInTx(tx, userId, tenantId);
        if (!access) return { access: undefined, entitlements: undefined };
        const entitlements = await this.entitlements.snapshotInTx(tx);
        return { access, entitlements };
      },
      { userId },
    );
  }

  private async resolveInTx(tx: Tx, userId: string, tenantId: string): Promise<Access | undefined> {
    const m = await tx.query(
      `SELECT tu.id, tu.status, tu.branch_ids, tu.role_id,
              r.key AS role_key, r.name AS role_name, r.is_system AS role_is_system,
              t.status AS tenant_status, t.name AS tenant_name
         FROM tenant_users tu
         JOIN roles r ON r.tenant_id = tu.tenant_id AND r.id = tu.role_id
         JOIN tenants t ON t.id = tu.tenant_id
        WHERE tu.user_id = $1 AND tu.tenant_id = $2`,
      [userId, tenantId],
    );
    const row = m.rows[0];
    if (!row) return undefined;
    const permissions =
      row.role_key === 'owner' && row.role_is_system === true
        ? new Set(PERMISSION_CATALOGUE)
        : expandPermissions(
            (
              await tx.query(`SELECT permission FROM role_permissions WHERE role_id = $1`, [
                row.role_id,
              ])
            ).rows.map((g) => g.permission as string),
          );
    const branches: string[] | null = row.branch_ids;
    return {
      membershipId: row.id,
      roleId: row.role_id,
      roleKey: row.role_key,
      roleName: row.role_name,
      tenantName: row.tenant_name,
      permissions,
      branchScope: branches && branches.length ? branches : 'all',
      tenantStatus: row.tenant_status,
      membershipStatus: row.status,
    } satisfies Access;
  }
}
