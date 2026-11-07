import { Inject, Injectable } from '@nestjs/common';
import { expandPermissions, PERMISSION_CATALOGUE } from '@barakah/contracts';
import { DbService } from '../db/db.service.js';

export interface Access {
  membershipId: string;
  roleId: string;
  roleKey: string;
  permissions: ReadonlySet<string>;
  /** 'all' or the branch ids this person is limited to (PRD RBAC-006). */
  branchScope: 'all' | string[];
  tenantStatus: string;
  membershipStatus: string;
}

/** Works out what a person may do in a company. Read fresh on every request, so changes apply at once. */
@Injectable()
export class AccessService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  async resolve(userId: string, tenantId: string): Promise<Access | undefined> {
    return this.db.forTenant(
      tenantId,
      async (tx) => {
        const m = await tx.query(
          `SELECT tu.id, tu.status, tu.branch_ids, tu.role_id, r.key AS role_key, t.status AS tenant_status
             FROM tenant_users tu
             JOIN roles r ON r.tenant_id = tu.tenant_id AND r.id = tu.role_id
             JOIN tenants t ON t.id = tu.tenant_id
            WHERE tu.user_id = $1 AND tu.tenant_id = $2`,
          [userId, tenantId],
        );
        const row = m.rows[0];
        if (!row) return undefined;
        const grants = await tx.query(
          `SELECT permission FROM role_permissions WHERE role_id = $1`,
          [row.role_id],
        );
        const permissions =
          row.role_key === 'owner' && (await this.isSystemRole(tx, row.role_id))
            ? new Set(PERMISSION_CATALOGUE)
            : expandPermissions(grants.rows.map((g) => g.permission as string));
        const branches: string[] | null = row.branch_ids;
        return {
          membershipId: row.id,
          roleId: row.role_id,
          roleKey: row.role_key,
          permissions,
          branchScope: branches && branches.length ? branches : 'all',
          tenantStatus: row.tenant_status,
          membershipStatus: row.status,
        } satisfies Access;
      },
      { userId },
    );
  }

  private async isSystemRole(tx: import('../db/db.service.js').Tx, roleId: string) {
    const r = await tx.query('SELECT is_system FROM roles WHERE id=$1', [roleId]);
    return r.rows[0]?.is_system === true;
  }
}
