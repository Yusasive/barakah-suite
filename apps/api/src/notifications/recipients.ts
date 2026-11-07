import { expandPermissions } from '@barakah/contracts';
import type { Tx } from '../db/db.service.js';

export interface Recipient {
  userId: string;
  email: string;
  name: string;
  roleId: string;
}

/** Active members of the company (in the transaction's scope) whose role grants a permission, wildcards expanded. */
export async function membersWithPermission(tx: Tx, permission: string): Promise<Recipient[]> {
  const members = await tx.query(
    `SELECT tu.user_id, u.email, u.name, tu.role_id FROM tenant_users tu JOIN users u ON u.id = tu.user_id WHERE tu.status = 'active'`,
  );
  const grants = await tx.query(`SELECT role_id, permission FROM role_permissions`);
  const byRole = new Map<string, string[]>();
  for (const g of grants.rows)
    byRole.set(g.role_id, [...(byRole.get(g.role_id) ?? []), g.permission]);
  const allowed = new Map<string, boolean>();
  const can = (roleId: string) => {
    if (!allowed.has(roleId))
      allowed.set(roleId, expandPermissions(byRole.get(roleId) ?? []).has(permission));
    return allowed.get(roleId)!;
  };
  return members.rows
    .filter((m) => can(m.role_id))
    .map((m) => ({ userId: m.user_id, email: m.email, name: m.name, roleId: m.role_id }));
}

export async function userById(tx: Tx, userId: string): Promise<Recipient | undefined> {
  const r = await tx.query(
    `SELECT tu.user_id, u.email, u.name, tu.role_id FROM tenant_users tu JOIN users u ON u.id = tu.user_id WHERE tu.user_id = $1 AND tu.status = 'active'`,
    [userId],
  );
  const m = r.rows[0];
  return m && { userId: m.user_id, email: m.email, name: m.name, roleId: m.role_id };
}
