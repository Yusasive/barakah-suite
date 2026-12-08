import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { expandPermissions, PERMISSION_CATALOGUE } from '@barakah/contracts';
import { Clock } from '../common/clock.js';
import { DomainError } from '../common/domain-error.js';
import { currentContext } from '../common/request-context.js';
import { type Env, ENV } from '../config/env.js';
import { AuditService } from '../audit/audit.service.js';
import { checkPasswordPolicy, hashPassword, verifyPassword } from '../auth/password.js';
import { randomToken, sha256Hex } from '../auth/crypto.js';
import { EntitlementsService } from '../access/entitlements.service.js';
import { MailService } from '../notifications/email.service.js';
import { EventsService } from '../workflow/events.service.js';
import { DbService, type Tx } from '../db/db.service.js';
import { Logger } from '../logger/logger.js';
import { checkUpload } from '../files/upload-policy.js';
import { ensureEmployeeForUser } from '../hr/employee-link.js';
import { assertCanGrant, actor, slug } from './org.guards.js';
import { type DocumentSettings, loadDocumentSettings } from '../accounting/document-settings.js';

interface BranchDetails {
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  bankAccountId?: string | null;
  invoicePrefix?: string | null;
}

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);
const INVITE_DAYS = 7;
const LOGO_MAX_BYTES = 2 * 1024 * 1024;
const sorted = (a: Iterable<string>) => [...new Set(a)].sort();

type Actor = ReturnType<typeof actor>;
interface RoleRow {
  id: string;
  key: string;
  name: string;
  description: string | null;
  is_system: boolean;
}

@Injectable()
export class OrgService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(EventsService) private readonly events: EventsService,
    @Inject(EntitlementsService) private readonly entitlements: EntitlementsService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Logger) private readonly log: Logger,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // =================================================================== logo

  async setLogo(file: { name: string; dataBase64: string }) {
    const a = actor();
    const content = Buffer.from(file.dataBase64, 'base64');
    if (content.length > LOGO_MAX_BYTES)
      throw fail('FILE_TOO_LARGE', 422, 'The logo is too large. Choose one up to 2 MB');
    const ok = checkUpload('image', { name: file.name, size: content.length, content });
    if (ok.mime !== 'image/png' && ok.mime !== 'image/jpeg')
      throw fail('TYPE_NOT_ALLOWED', 422, 'Use a PNG or JPEG image for the logo');
    await this.db.forTenant(a.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO tenant_logos (tenant_id, mime, content, updated_by) VALUES ($1,$2,$3,$4)
         ON CONFLICT (tenant_id) DO UPDATE SET mime=EXCLUDED.mime, content=EXCLUDED.content, updated_at=now(), updated_by=EXCLUDED.updated_by`,
        [a.tenantId, ok.mime, content, a.userId],
      );
      await this.audit.record(tx, {
        module: 'org',
        action: 'logo_changed',
        entityType: 'tenant',
        entityId: a.tenantId,
        summary: 'Company logo changed',
      });
    });
  }

  async removeLogo() {
    const a = actor();
    await this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(`DELETE FROM tenant_logos WHERE tenant_id=$1`, [a.tenantId]);
      if (r.rowCount)
        await this.audit.record(tx, {
          module: 'org',
          action: 'logo_removed',
          entityType: 'tenant',
          entityId: a.tenantId,
          summary: 'Company logo removed',
        });
    });
  }

  async getLogo(): Promise<{ mime: string; content: Buffer } | null> {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = (await tx.query(`SELECT mime, content FROM tenant_logos`)).rows[0];
      return r ? { mime: r.mime as string, content: r.content as Buffer } : null;
    });
  }

  // =================================================================== roles

  private async grantsOf(tx: Tx, roleId: string): Promise<string[]> {
    return (
      await tx.query(
        `SELECT permission FROM role_permissions WHERE role_id=$1 ORDER BY permission`,
        [roleId],
      )
    ).rows.map((r) => r.permission);
  }

  private async loadRole(tx: Tx, id: string, lock = false): Promise<RoleRow> {
    const r = await tx.query<RoleRow>(
      `SELECT id, key, name, description, is_system FROM roles WHERE id=$1 ${lock ? 'FOR UPDATE' : ''}`,
      [id],
    );
    if (!r.rows[0]) throw fail('ROLE_NOT_FOUND', 404, 'Role not found');
    return r.rows[0];
  }

  permissionCatalogue() {
    return { permissions: PERMISSION_CATALOGUE };
  }

  async listRoles() {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT r.id, r.key, r.name, r.description, r.is_system,
                (SELECT count(*)::int FROM role_permissions rp WHERE rp.role_id = r.id) AS permission_count,
                (SELECT count(*)::int FROM tenant_users tu WHERE tu.role_id = r.id) AS member_count
           FROM roles r ORDER BY r.is_system DESC, r.name`,
      );
      return {
        roles: r.rows.map((x) => ({
          id: x.id,
          key: x.key,
          name: x.name,
          description: x.description,
          isSystem: x.is_system,
          permissionCount: x.permission_count,
          memberCount: x.member_count,
        })),
      };
    });
  }

  async getRole(id: string) {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const role = await this.loadRole(tx, id);
      return {
        id: role.id,
        key: role.key,
        name: role.name,
        description: role.description,
        isSystem: role.is_system,
        permissions: await this.grantsOf(tx, id),
      };
    });
  }

  async createRole(input: {
    name: string;
    description?: string;
    permissions?: string[];
    copyFromRoleId?: string;
  }) {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const grants = sorted(
        input.copyFromRoleId
          ? await this.grantsOfExisting(tx, input.copyFromRoleId)
          : input.permissions!,
      );
      assertCanGrant(a.permissions, grants);
      const key = `custom_${slug(input.name)}`;
      const clash = await tx.query(`SELECT 1 FROM roles WHERE key=$1 OR lower(name)=lower($2)`, [
        key,
        input.name,
      ]);
      if (clash.rowCount)
        throw fail('ROLE_NAME_TAKEN', 409, 'A role with this name already exists');
      const id = randomUUID();
      await tx.query(
        `INSERT INTO roles (id, tenant_id, key, name, description, is_system) VALUES ($1,$2,$3,$4,$5,false)`,
        [id, a.tenantId, key, input.name, input.description ?? null],
      );
      for (const g of grants)
        await tx.query(
          `INSERT INTO role_permissions (tenant_id, role_id, permission) VALUES ($1,$2,$3)`,
          [a.tenantId, id, g],
        );
      await this.audit.record(tx, {
        module: 'org',
        action: 'role_created',
        category: 'security',
        entityType: 'role',
        entityId: id,
        summary: `Role "${input.name}" created with ${expandPermissions(grants).size} permissions`,
        changes: { name: { from: null, to: input.name }, permissions: { added: grants } },
      });
      return { id, key, name: input.name };
    });
  }

  private async grantsOfExisting(tx: Tx, roleId: string): Promise<string[]> {
    await this.loadRole(tx, roleId);
    return this.grantsOf(tx, roleId);
  }

  async updateRole(
    id: string,
    input: { name?: string; description?: string | null; permissions?: string[] },
  ) {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const role = await this.loadRole(tx, id, true);
      if (role.is_system)
        throw fail(
          'SYSTEM_ROLE_LOCKED',
          409,
          'Default roles cannot be edited. Copy the role and change the copy',
        );
      const changes: Record<string, unknown> = {};
      if (input.name !== undefined && input.name !== role.name) {
        const clash = await tx.query(
          `SELECT 1 FROM roles WHERE lower(name)=lower($1) AND id <> $2`,
          [input.name, id],
        );
        if (clash.rowCount)
          throw fail('ROLE_NAME_TAKEN', 409, 'A role with this name already exists');
        await tx.query(`UPDATE roles SET name=$2, updated_at=now() WHERE id=$1`, [id, input.name]);
        changes.name = { from: role.name, to: input.name };
      }
      if (input.description !== undefined && input.description !== role.description) {
        await tx.query(`UPDATE roles SET description=$2, updated_at=now() WHERE id=$1`, [
          id,
          input.description,
        ]);
        changes.description = { from: role.description, to: input.description };
      }
      if (input.permissions) {
        const next = sorted(input.permissions);
        const current = await this.grantsOf(tx, id);
        const added = next.filter((g) => !current.includes(g));
        const removed = current.filter((g) => !next.includes(g));
        if (added.length) assertCanGrant(a.permissions, added); // taking permissions away is always allowed; giving them is not
        for (const g of removed)
          await tx.query(`DELETE FROM role_permissions WHERE role_id=$1 AND permission=$2`, [
            id,
            g,
          ]);
        for (const g of added)
          await tx.query(
            `INSERT INTO role_permissions (tenant_id, role_id, permission) VALUES ($1,$2,$3)`,
            [a.tenantId, id, g],
          );
        if (added.length || removed.length) changes.permissions = { added, removed };
        await tx.query(`UPDATE roles SET updated_at=now() WHERE id=$1`, [id]);
      }
      if (Object.keys(changes).length) {
        await this.audit.record(tx, {
          module: 'org',
          action: 'role_updated',
          category: 'security',
          entityType: 'role',
          entityId: id,
          summary: `Role "${input.name ?? role.name}" changed`,
          changes,
        });
      }
      return { id };
    });
  }

  async deleteRole(id: string) {
    const a = actor();
    await this.db.forTenant(a.tenantId, async (tx) => {
      const role = await this.loadRole(tx, id, true);
      if (role.is_system) throw fail('SYSTEM_ROLE_LOCKED', 409, 'Default roles cannot be deleted');
      const use = await tx.query(
        `SELECT (SELECT count(*)::int FROM tenant_users WHERE role_id=$1) AS members,
                (SELECT count(*)::int FROM invitations WHERE role_id=$1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > $2) AS invites`,
        [id, this.clock.now().toISOString()],
      );
      const { members, invites } = use.rows[0];
      if (members || invites) {
        throw new DomainError(
          'ROLE_IN_USE',
          409,
          `This role is still used by ${members} member(s) and ${invites} pending invitation(s). Move them to another role first`,
        );
      }
      await tx.query(`DELETE FROM roles WHERE id=$1`, [id]);
      await this.audit.record(tx, {
        module: 'org',
        action: 'role_deleted',
        category: 'security',
        entityType: 'role',
        entityId: id,
        summary: `Role "${role.name}" deleted`,
      });
    });
  }

  // ================================================================== members

  async listMembers() {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT tu.id AS membership_id, u.id AS user_id, u.name, u.email, tu.status, tu.branch_ids, tu.last_used_at, tu.created_at,
                r.id AS role_id, r.key AS role_key, r.name AS role_name, (u.totp_enabled_at IS NOT NULL) AS two_factor,
                (SELECT (extract(epoch from a.updated_at) * 1000)::bigint FROM user_avatars a WHERE a.user_id = u.id) AS avatar_version
           FROM tenant_users tu JOIN users u ON u.id = tu.user_id
           JOIN roles r ON r.tenant_id = tu.tenant_id AND r.id = tu.role_id ORDER BY tu.created_at`,
      );
      return {
        members: r.rows.map((x) => ({
          id: x.membership_id,
          userId: x.user_id,
          name: x.name,
          email: x.email,
          status: x.status,
          role: { id: x.role_id, key: x.role_key, name: x.role_name },
          branchIds: x.branch_ids ?? null,
          twoFactorEnabled: x.two_factor,
          lastUsedAt: x.last_used_at,
          avatarVersion: x.avatar_version === null ? null : Number(x.avatar_version),
        })),
      };
    });
  }

  async getMemberAvatar(
    userId: string,
  ): Promise<{ mime: string; content: Buffer; version: number } | null> {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = (
        await tx.query(
          `SELECT mime, content, (extract(epoch from updated_at) * 1000)::bigint AS v FROM user_avatars WHERE user_id=$1`,
          [userId],
        )
      ).rows[0];
      return r
        ? { mime: r.mime as string, content: r.content as Buffer, version: Number(r.v) }
        : null;
    });
  }

  private async loadMember(tx: Tx, membershipId: string) {
    const r = await tx.query(
      `SELECT tu.id, tu.user_id, tu.status, tu.branch_ids, tu.role_id, r.key AS role_key, r.is_system, r.name AS role_name, u.email
         FROM tenant_users tu JOIN roles r ON r.tenant_id = tu.tenant_id AND r.id = tu.role_id JOIN users u ON u.id = tu.user_id
        WHERE tu.id = $1 FOR UPDATE OF tu`,
      [membershipId],
    );
    if (!r.rows[0]) throw fail('MEMBER_NOT_FOUND', 404, 'Member not found');
    return r.rows[0];
  }

  private async lockOwners(tx: Tx): Promise<Array<{ id: string }>> {
    return (
      await tx.query(
        `SELECT tu.id FROM tenant_users tu JOIN roles r ON r.tenant_id = tu.tenant_id AND r.id = tu.role_id
          WHERE r.key = 'owner' AND r.is_system AND tu.status = 'active' ORDER BY tu.id FOR UPDATE OF tu`,
      )
    ).rows;
  }

  private async assertNotLastOwner(
    tx: Tx,
    member: { id: string; role_key: string; is_system: boolean; status: string },
    becomingNonOwner: boolean,
  ) {
    if (
      !(
        member.role_key === 'owner' &&
        member.is_system &&
        member.status === 'active' &&
        becomingNonOwner
      )
    )
      return;
    const owners = await this.lockOwners(tx);
    if (owners.filter((o) => o.id !== member.id).length === 0)
      throw fail(
        'LAST_OWNER',
        409,
        'A company must keep at least one active Owner. Make someone else an Owner first',
      );
  }

  private async assertOutranks(tx: Tx, a: Actor, roleId: string) {
    assertCanGrant(
      a.permissions,
      await this.grantsOf(tx, roleId).then((g) => (g.includes('*:*:*') ? ['*:*:*'] : g)),
    );
  }

  private async validBranches(tx: Tx, ids: string[] | null | undefined): Promise<string[] | null> {
    if (!ids || ids.length === 0) return null; // no restriction: all branches
    const unique = [...new Set(ids)];
    const found = await tx.query(`SELECT id FROM branches WHERE id = ANY($1) AND is_active`, [
      unique,
    ]);
    if (found.rowCount !== unique.length)
      throw fail('BRANCH_NOT_FOUND', 422, 'One or more branches do not exist or are inactive');
    return unique;
  }

  async updateMember(
    membershipId: string,
    input: { roleId?: string; branchIds?: string[] | null },
  ) {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      await this.lockOwners(tx); // always first, so concurrent member changes queue instead of deadlocking
      const m = await this.loadMember(tx, membershipId);
      await this.assertOutranks(tx, a, m.role_id);
      const changes: Record<string, unknown> = {};
      let action = 'user_updated';
      if (input.roleId && input.roleId !== m.role_id) {
        const next = await this.loadRole(tx, input.roleId);
        await this.assertOutranks(tx, a, next.id);
        await this.assertNotLastOwner(tx, m, !(next.key === 'owner' && next.is_system));
        await tx.query(`UPDATE tenant_users SET role_id=$2 WHERE id=$1`, [membershipId, next.id]);
        changes.role = { from: m.role_name, to: next.name };
        action = 'user_role_changed';
        await this.events.emit(tx, {
          type: 'org.member.role_changed',
          aggregateType: 'member',
          aggregateId: m.user_id,
          payload: { userId: m.user_id, from: m.role_name, to: next.name },
        });
      }
      if (input.branchIds !== undefined) {
        const branches = await this.validBranches(tx, input.branchIds);
        await tx.query(`UPDATE tenant_users SET branch_ids=$2 WHERE id=$1`, [
          membershipId,
          branches,
        ]);
        changes.branches = { from: m.branch_ids ?? 'all', to: branches ?? 'all' };
        if (action === 'user_updated') action = 'user_branches_changed';
      }
      if (Object.keys(changes).length) {
        await this.audit.record(tx, {
          module: 'org',
          action,
          category: 'security',
          entityType: 'member',
          entityId: m.user_id,
          summary: `Access changed for ${m.email}`,
          changes,
        });
      }
      return { id: membershipId };
    });
  }

  async setMemberStatus(membershipId: string, status: 'active' | 'deactivated') {
    const a = actor();
    await this.db.forTenant(a.tenantId, async (tx) => {
      await this.lockOwners(tx); // same lock order as updateMember
      const m = await this.loadMember(tx, membershipId);
      if (m.status === status) return;
      if (status === 'active') await this.entitlements.assertCanAddUser(tx);
      if (status === 'deactivated') {
        if (m.id === a.membershipId)
          throw fail('CANNOT_DEACTIVATE_SELF', 409, 'You cannot deactivate yourself');
        await this.assertOutranks(tx, a, m.role_id);
        await this.assertNotLastOwner(tx, m, true);
      }
      await tx.query(
        `UPDATE tenant_users SET status=$2, deactivated_at = CASE WHEN $2 = 'deactivated' THEN $3::timestamptz ELSE NULL END WHERE id=$1`,
        [membershipId, status, this.clock.now().toISOString()],
      );
      await this.audit.record(tx, {
        module: 'org',
        action: status === 'deactivated' ? 'user_deactivated' : 'user_reactivated',
        category: 'security',
        entityType: 'member',
        entityId: m.user_id,
        summary: `${m.email} ${status === 'deactivated' ? 'deactivated' : 'reactivated'}`,
        changes: { status: { from: m.status, to: status } },
      });
    });
  }

  // ============================================================== invitations

  async listInvitations() {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT i.id, i.email, i.branch_ids, i.expires_at, i.created_at, r.id AS role_id, r.name AS role_name
           FROM invitations i JOIN roles r ON r.tenant_id = i.tenant_id AND r.id = i.role_id
          WHERE i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > $1 ORDER BY i.created_at DESC`,
        [this.clock.now().toISOString()],
      );
      return {
        invitations: r.rows.map((x) => ({
          id: x.id,
          email: x.email,
          role: { id: x.role_id, name: x.role_name },
          branchIds: x.branch_ids ?? null,
          expiresAt: x.expires_at,
          createdAt: x.created_at,
        })),
      };
    });
  }

  async invite(input: { email: string; roleId: string; branchIds?: string[] | null }) {
    const a = actor();
    const token = `${a.tenantId}.${randomToken()}`;
    const now = this.clock.now();
    const out = await this.db.forTenant(a.tenantId, async (tx) => {
      const role = await this.loadRole(tx, input.roleId);
      await this.assertOutranks(tx, a, role.id);
      const existing = await tx.query(
        `SELECT tu.status FROM tenant_users tu JOIN users u ON u.id = tu.user_id WHERE lower(u.email) = lower($1)`,
        [input.email],
      );
      if (existing.rows[0]?.status === 'active')
        throw fail('ALREADY_MEMBER', 409, 'This person is already a member');
      if (existing.rows[0]?.status === 'deactivated')
        throw fail(
          'MEMBER_DEACTIVATED',
          409,
          'This person is a deactivated member. Reactivate them instead',
        );
      await this.entitlements.assertCanAddUser(tx);
      const branches = await this.validBranches(tx, input.branchIds);
      await tx.query(
        `UPDATE invitations SET revoked_at=$2 WHERE lower(email)=lower($1) AND accepted_at IS NULL AND revoked_at IS NULL`,
        [input.email, now.toISOString()],
      ); // a new invitation replaces the old one
      const id = randomUUID();
      await tx.query(
        `INSERT INTO invitations (id, tenant_id, email, role_id, branch_ids, token_hash, invited_by, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          id,
          a.tenantId,
          input.email,
          role.id,
          branches,
          sha256Hex(token),
          a.userId,
          new Date(now.getTime() + INVITE_DAYS * 86_400_000).toISOString(),
        ],
      );
      const company = (await tx.query(`SELECT name FROM tenants WHERE id=$1`, [a.tenantId])).rows[0]
        .name as string;
      await this.audit.record(tx, {
        module: 'org',
        action: 'invitation_sent',
        category: 'security',
        entityType: 'invitation',
        entityId: id,
        summary: `Invited ${input.email} as ${role.name}`,
        changes: { email: input.email, role: role.name },
      });
      return { id, company, roleName: role.name };
    });
    try {
      await this.mail.send(
        {
          to: input.email,
          kind: 'invitation',
          token,
          subject: `You are invited to ${out.company} on Barakah Suite`,
          text: `You have been invited to join ${out.company} as ${out.roleName}.\n\nAccept here:\n${this.env.APP_BASE_URL}/accept-invitation?token=${token}\n\nThe link works once and expires in ${INVITE_DAYS} days.`,
        },
        { tenantId: a.tenantId },
      );
    } catch (e) {
      this.log.error({ err: e }, 'could not send invitation e-mail');
    }
    return { id: out.id };
  }

  async staffResendInvitation(tenantId: string, invitationId: string): Promise<{ email: string }> {
    const token = `${tenantId}.${randomToken()}`;
    const now = this.clock.now();
    const out = await this.db.forTenant(tenantId, async (tx) => {
      const inv = (
        await tx.query(
          `SELECT i.*, r.name AS role_name FROM invitations i JOIN roles r ON r.tenant_id = i.tenant_id AND r.id = i.role_id
            WHERE i.id=$1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL FOR UPDATE OF i`,
          [invitationId],
        )
      ).rows[0];
      if (!inv) throw fail('INVITATION_NOT_FOUND', 404, 'That invitation is no longer waiting');
      await tx.query(`UPDATE invitations SET revoked_at=$2 WHERE id=$1`, [
        inv.id,
        now.toISOString(),
      ]);
      const id = randomUUID();
      await tx.query(
        `INSERT INTO invitations (id, tenant_id, email, role_id, branch_ids, token_hash, invited_by, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          id,
          tenantId,
          inv.email,
          inv.role_id,
          inv.branch_ids,
          sha256Hex(token),
          inv.invited_by,
          new Date(now.getTime() + INVITE_DAYS * 86_400_000).toISOString(),
        ],
      );
      const company = (await tx.query(`SELECT name FROM tenants WHERE id=$1`, [tenantId])).rows[0]
        .name as string;
      await this.audit.record(tx, {
        actorType: 'platform_user',
        actorId: null,
        module: 'org',
        action: 'invitation_resent',
        category: 'security',
        entityType: 'invitation',
        entityId: id,
        summary: `Invitation for ${inv.email} sent again by Barakah Suite staff`,
      });
      return { email: inv.email as string, company, roleName: inv.role_name as string };
    });
    try {
      await this.mail.send(
        {
          to: out.email,
          kind: 'invitation',
          token,
          subject: `You are invited to ${out.company} on Barakah Suite`,
          text: `You have been invited to join ${out.company} as ${out.roleName}.\n\nAccept here:\n${this.env.APP_BASE_URL}/accept-invitation?token=${token}\n\nThe link works once and expires in ${INVITE_DAYS} days.`,
        },
        { tenantId },
      );
    } catch (e) {
      this.log.error({ err: e }, 'could not send invitation e-mail');
    }
    return { email: out.email };
  }

  async revokeInvitation(id: string) {
    const a = actor();
    await this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `UPDATE invitations SET revoked_at=$2 WHERE id=$1 AND accepted_at IS NULL AND revoked_at IS NULL RETURNING email`,
        [id, this.clock.now().toISOString()],
      );
      if (!r.rowCount)
        throw fail('INVITATION_NOT_FOUND', 404, 'Invitation not found, or already used');
      await this.audit.record(tx, {
        module: 'org',
        action: 'invitation_revoked',
        category: 'security',
        entityType: 'invitation',
        entityId: id,
        summary: `Invitation for ${r.rows[0].email} cancelled`,
      });
    });
  }

  async acceptInvitation(
    input: { token: string; name?: string; password?: string },

    signedInUserId?: string,
  ): Promise<{ tenantId: string; email: string }> {
    const bad = () =>
      fail('TOKEN_INVALID', 400, 'This invitation is not valid, has expired, or was already used');
    const tenantId = input.token.split('.')[0] ?? '';
    if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw bad();
    const hash = sha256Hex(input.token);
    const now = this.clock.now().toISOString();

    const inv = await this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT i.*, r.key AS role_key FROM invitations i JOIN roles r ON r.tenant_id=i.tenant_id AND r.id=i.role_id WHERE i.token_hash=$1`,
        [hash],
      );
      return r.rows[0];
    });
    if (!inv || inv.accepted_at || inv.revoked_at || new Date(inv.expires_at) <= new Date(now))
      throw bad();

    const existing = signedInUserId
      ? await this.db.forUser(
          signedInUserId,
          async (tx) =>
            (await tx.query(`SELECT id, email FROM users WHERE id=$1`, [signedInUserId])).rows[0],
        )
      : await this.db.forSignIn(
          inv.email,
          async (tx) =>
            (
              await tx.query(`SELECT id, password_hash FROM users WHERE lower(email)=lower($1)`, [
                inv.email,
              ])
            ).rows[0],
        );
    let userId: string;
    let passwordHash: string | null = null;
    if (signedInUserId) {
      // Already signed in, so the invitation must have been sent to this very account's address.
      if (!existing || existing.email.toLowerCase() !== String(inv.email).toLowerCase())
        throw fail(
          'INVITATION_WRONG_ACCOUNT',
          403,
          `This invitation was sent to ${inv.email}. Sign in with that address to accept it`,
        );
      userId = existing.id;
    } else if (input.password === undefined) {
      throw new DomainError('VALIDATION_FAILED', 422, 'Enter your password', [
        { path: 'password', message: 'Required', code: 'required' },
      ]);
    } else if (existing) {
      if (!(await verifyPassword(existing.password_hash, input.password)))
        throw fail('INVALID_CREDENTIALS', 401, 'Password is not correct');
      userId = existing.id;
    } else {
      if (!input.name)
        throw new DomainError('VALIDATION_FAILED', 422, 'Tell us your name', [
          { path: 'name', message: 'Required', code: 'required' },
        ]);
      const issues = checkPasswordPolicy(input.password, inv.email);
      if (issues.length)
        throw new DomainError(
          'WEAK_PASSWORD',
          422,
          'Choose a stronger password',
          issues.map((i) => ({ path: 'password', message: i, code: i })),
        );
      userId = randomUUID();
      passwordHash = await hashPassword(input.password);
    }

    try {
      await this.db.run({ tenantId, userId }, async (tx) => {
        const won = await tx.query(
          `UPDATE invitations SET accepted_at=$2 WHERE id=$1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > $2 RETURNING id`,
          [inv.id, now],
        );
        if (!won.rowCount) throw bad();
        await this.entitlements.assertCanAddUser(tx, { excludeInvitationId: inv.id });
        if (passwordHash) {
          await tx.query(
            `INSERT INTO users (id, email, password_hash, name, email_verified_at) VALUES ($1,$2,$3,$4,$5)`,
            [userId, inv.email, passwordHash, input.name, now],
          ); // the invitation proves the address
        }
        await tx.query(
          `INSERT INTO tenant_users (id, tenant_id, user_id, role_id, branch_ids, status) VALUES ($1,$2,$3,$4,$5,'active')`,
          [randomUUID(), tenantId, userId, inv.role_id, inv.branch_ids],
        );
        // everyone who joins is an employee too, so they can clock in, ask for leave and be appraised
        await ensureEmployeeForUser(tx, {
          tenantId,
          userId,
          branchIds: inv.branch_ids,
          hireDate: now.slice(0, 10),
        });
        await this.audit.record(tx, {
          actorType: 'tenant_user',
          actorId: userId,
          actorRole: inv.role_key,
          module: 'org',
          action: 'invitation_accepted',
          category: 'security',
          entityType: 'invitation',
          entityId: inv.id,
          summary: `${inv.email} joined`,
          changes: { newAccount: !existing },
        });
        await this.events.emit(tx, {
          type: 'org.invitation.accepted',
          aggregateType: 'invitation',
          aggregateId: inv.id,
          payload: { invitedBy: inv.invited_by, email: inv.email },
        });
      });
    } catch (e) {
      const c = (e as { constraint?: string }).constraint;
      if (c === 'tenant_users_tenant_id_user_id_key')
        throw fail('ALREADY_MEMBER', 409, 'This person is already a member');
      if (c === 'users_email_lower_uq')
        throw fail(
          'EMAIL_ALREADY_REGISTERED',
          409,
          'An account with this e-mail already exists. Try again to sign in with it',
        );
      throw e;
    }
    return { tenantId, email: inv.email };
  }

  // ================================================================== branches

  async listBranches() {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT b.id, b.code, b.name, b.is_default, b.is_active, b.address, b.phone, b.email,
                b.bank_account_id, ba.name AS bank_account_name, b.invoice_prefix
           FROM branches b LEFT JOIN bank_accounts ba ON ba.id = b.bank_account_id
          ORDER BY b.is_default DESC, b.code`,
      );
      return {
        branches: r.rows.map((x) => ({
          id: x.id,
          code: x.code,
          name: x.name,
          isDefault: x.is_default,
          isActive: x.is_active,
          address: x.address ?? null,
          phone: x.phone ?? null,
          email: x.email ?? null,
          bankAccountId: x.bank_account_id ?? null,
          bankAccountName: x.bank_account_name ?? null,
          invoicePrefix: x.invoice_prefix ?? null,
        })),
      };
    });
  }

  private async checkBranchDetails(tx: Tx, id: string | null, input: BranchDetails): Promise<void> {
    if (input.bankAccountId) {
      const ok = await tx.query(`SELECT 1 FROM bank_accounts WHERE id=$1`, [input.bankAccountId]);
      if (!ok.rowCount)
        throw fail('BANK_ACCOUNT_NOT_FOUND', 422, 'That bank account was not found');
    }
    if (input.invoicePrefix) {
      if (input.invoicePrefix === 'INV')
        throw fail(
          'PREFIX_TAKEN',
          409,
          'INV is the company-wide invoice prefix. Choose another for this branch, such as its code',
        );
      const clash = await tx.query(
        `SELECT 1 FROM branches WHERE invoice_prefix=$1 AND ($2::uuid IS NULL OR id <> $2)`,
        [input.invoicePrefix, id],
      );
      if (clash.rowCount)
        throw fail(
          'PREFIX_TAKEN',
          409,
          'Another branch already numbers its invoices with that prefix',
        );
    }
  }

  async createBranch(input: { code: string; name: string } & BranchDetails) {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const ent = await this.entitlements.snapshotInTx(tx);
      if (!ent.features.multi_branch) {
        throw fail(
          'ENTERPRISE_PLAN_REQUIRED',
          402,
          'Multiple branches are available on Enterprise plans only. Upgrade your plan to add branches.',
        );
      }
      if ((await tx.query(`SELECT 1 FROM branches WHERE code=$1`, [input.code])).rowCount)
        throw fail('BRANCH_CODE_TAKEN', 409, 'A branch with this code already exists');
      await this.checkBranchDetails(tx, null, input);
      const id = randomUUID();
      await tx.query(
        `INSERT INTO branches (id, tenant_id, code, name, address, phone, email, bank_account_id, invoice_prefix)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          id,
          a.tenantId,
          input.code,
          input.name,
          input.address || null,
          input.phone || null,
          input.email || null,
          input.bankAccountId ?? null,
          input.invoicePrefix || null,
        ],
      );
      await this.audit.record(tx, {
        module: 'org',
        action: 'branch_created',
        entityType: 'branch',
        entityId: id,
        summary: `Branch ${input.code} created`,
        changes: { code: { from: null, to: input.code }, name: { from: null, to: input.name } },
      });
      return { id };
    });
  }

  async updateBranch(id: string, input: { name?: string; isActive?: boolean } & BranchDetails) {
    const a = actor();
    await this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(`SELECT * FROM branches WHERE id=$1 FOR UPDATE`, [id]);
      const b = r.rows[0];
      if (!b) throw fail('BRANCH_NOT_FOUND', 404, 'Branch not found');
      if (input.isActive === false && b.is_default)
        throw fail('DEFAULT_BRANCH', 409, 'The default branch cannot be deactivated');
      await this.checkBranchDetails(tx, id, input);
      const pick = <T>(v: T | undefined, cur: T) => (v === undefined ? cur : v);
      const next = {
        name: input.name ?? b.name,
        is_active: input.isActive ?? b.is_active,
        address: pick(input.address, b.address) || null,
        phone: pick(input.phone, b.phone) || null,
        email: pick(input.email, b.email) || null,
        bank_account_id: pick(input.bankAccountId, b.bank_account_id) ?? null,
        invoice_prefix: pick(input.invoicePrefix, b.invoice_prefix) || null,
      };
      await tx.query(
        `UPDATE branches SET name=$2, is_active=$3, address=$4, phone=$5, email=$6, bank_account_id=$7, invoice_prefix=$8,
                updated_at=now() WHERE id=$1`,
        [
          id,
          next.name,
          next.is_active,
          next.address,
          next.phone,
          next.email,
          next.bank_account_id,
          next.invoice_prefix,
        ],
      );
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const k of Object.keys(next) as Array<keyof typeof next>)
        if ((b[k] ?? null) !== next[k]) changes[k] = { from: b[k] ?? null, to: next[k] };
      await this.audit.record(tx, {
        module: 'org',
        action: 'branch_updated',
        entityType: 'branch',
        entityId: id,
        summary: `Branch ${b.name} changed`,
        changes,
      });
    });
  }

  // =========================================================== company profile

  async getProfile() {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const t = (
        await tx.query(
          `SELECT name, category, address, state, country, phone, email, base_currency, fiscal_year_start_month, plan_key, trial_ends_at, status,
                  EXISTS (SELECT 1 FROM tenant_logos WHERE tenant_id = tenants.id) AS has_logo FROM tenants WHERE id=$1`,
          [a.tenantId],
        )
      ).rows[0];
      return {
        name: t.name,
        hasLogo: t.has_logo as boolean,
        category: t.category,
        address: t.address,
        state: t.state,
        country: t.country,
        phone: t.phone,
        email: t.email,
        baseCurrency: t.base_currency,
        fiscalYearStartMonth: t.fiscal_year_start_month,
        planKey: t.plan_key,
        trialEndsAt: t.trial_ends_at,
        status: t.status,
      };
    });
  }

  async updateProfile(input: Record<string, string | null | undefined>) {
    const a = actor();
    await this.db.forTenant(a.tenantId, async (tx) => {
      const before = (
        await tx.query(
          `SELECT name, category, address, state, phone, email FROM tenants WHERE id=$1 FOR UPDATE`,
          [a.tenantId],
        )
      ).rows[0];
      const fields = ['name', 'category', 'address', 'state', 'phone', 'email'] as const;
      const next = {
        ...before,
        ...Object.fromEntries(
          Object.entries(input).filter(
            ([k, v]) => (fields as readonly string[]).includes(k) && v !== undefined,
          ),
        ),
      };
      await tx.query(
        `UPDATE tenants SET name=$2, category=$3, address=$4, state=$5, phone=$6, email=$7, updated_at=now() WHERE id=$1`,
        [a.tenantId, next.name, next.category, next.address, next.state, next.phone, next.email],
      );
      const changes = Object.fromEntries(
        fields
          .filter((f) => before[f] !== next[f])
          .map((f) => [f, { from: before[f], to: next[f] }]),
      );
      if (Object.keys(changes).length)
        await this.audit.record(tx, {
          module: 'org',
          action: 'company_updated',
          entityType: 'tenant',
          entityId: a.tenantId,
          summary: 'Company profile changed',
          changes,
        });
    });
  }

  async getDocumentBranding() {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => ({
      showBranding: (await loadDocumentSettings(tx, this.entitlements)).settings.showBranding,
    }));
  }

  async getDocumentSettings() {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await loadDocumentSettings(tx, this.entitlements);
      return { ...r.stored, canCustomise: r.paying, effective: r.settings };
    });
  }

  async updateDocumentSettings(input: Partial<DocumentSettings>) {
    const a = actor();
    await this.db.forTenant(a.tenantId, async (tx) => {
      const r = await loadDocumentSettings(tx, this.entitlements);
      if (!r.paying)
        throw fail(
          'PLAN_REQUIRED',
          402,
          'Invoice settings are part of the paid plans. Choose a plan to set your own template, terms and footer',
        );
      const next: DocumentSettings = { ...r.stored };
      for (const [k, v] of Object.entries(input) as Array<[keyof DocumentSettings, unknown]>) {
        if (v === undefined) continue;
        (next as unknown as Record<string, unknown>)[k] =
          typeof v === 'string' ? v.trim() || null : v;
      }
      await tx.query(`UPDATE tenant_settings SET document_settings=$1::jsonb, updated_at=now()`, [
        JSON.stringify(next),
      ]);
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const k of Object.keys(next) as Array<keyof DocumentSettings>)
        if (r.stored[k] !== next[k]) changes[k] = { from: r.stored[k], to: next[k] };
      if (Object.keys(changes).length)
        await this.audit.record(tx, {
          module: 'org',
          action: 'setting_changed',
          entityType: 'tenant_settings',
          summary: 'Invoice settings changed',
          changes,
        });
    });
  }

  /** Where the business's members are signed in (FEAT-08): one row per sign-in currently using this business. */
  async teamSessions() {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT rt.family_id, rt.user_id, u.name, u.email,
                min(rt.created_at) AS started_at, max(rt.created_at) AS last_active_at,
                max(rt.user_agent) AS user_agent, max(rt.ip) AS ip, max(rt.sign_in_method) AS sign_in_method
           FROM refresh_tokens rt
           JOIN tenant_users tu ON tu.user_id = rt.user_id AND tu.tenant_id = $1 AND tu.status = 'active'
           JOIN users u ON u.id = rt.user_id
          WHERE rt.active_tenant_id = $1 AND rt.revoked_at IS NULL AND rt.expires_at > now()
          GROUP BY rt.family_id, rt.user_id, u.name, u.email
          ORDER BY max(rt.created_at) DESC
          LIMIT 200`,
        [a.tenantId],
      );
      return {
        sessions: r.rows.map((x) => ({
          id: x.family_id as string,
          userId: x.user_id as string,
          name: x.name as string,
          email: x.email as string,
          startedAt: new Date(x.started_at).toISOString(),
          lastActiveAt: new Date(x.last_active_at).toISOString(),
          userAgent: (x.user_agent as string | null) ?? null,
          ip: (x.ip as string | null) ?? null,
          signInMethod: (x.sign_in_method as string | null) ?? null,
          current: x.family_id === currentContext()?.sessionId,
        })),
      };
    });
  }

  /** Ends one member's sign-in in this business. It cannot renew again; its last access lasts at most 15 minutes. */
  async endTeamSession(familyId: string) {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query<{ user_id: string }>(
        `UPDATE refresh_tokens rt SET revoked_at = now()
           FROM tenant_users tu
          WHERE rt.family_id = $2 AND rt.active_tenant_id = $1 AND rt.revoked_at IS NULL
            AND tu.user_id = rt.user_id AND tu.tenant_id = $1
          RETURNING rt.user_id`,
        [a.tenantId, familyId],
      );
      if (!r.rowCount)
        throw fail('NOT_FOUND', 404, 'That sign-in was not found or has already ended');
      const who = (
        await tx.query<{ name: string }>(`SELECT name FROM users WHERE id = $1`, [
          r.rows[0]!.user_id,
        ])
      ).rows[0]?.name;
      await this.audit.record(tx, {
        module: 'org',
        action: 'member_session_ended',
        category: 'security',
        entityType: 'user',
        entityId: r.rows[0]!.user_id,
        summary: `Signed ${who ?? 'a member'} out of the company`,
      });
      return { ended: true };
    });
  }

  async getSettings() {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const s = (
        await tx.query(
          `SELECT negative_stock_policy, accounting_method, costing_method, require_two_factor,
                  session_idle_minutes, session_max_hours, allowed_sign_in FROM tenant_settings`,
        )
      ).rows[0];
      return {
        negativeStockPolicy: s.negative_stock_policy,
        accountingMethod: s.accounting_method,
        costingMethod: s.costing_method as 'weighted_average' | 'fifo' | 'lifo' | 'fefo',
        requireTwoFactor: s.require_two_factor === true,
        sessionIdleMinutes: (s.session_idle_minutes as number | null) ?? null,
        sessionMaxHours: (s.session_max_hours as number | null) ?? null,
        allowedSignIn: (s.allowed_sign_in as 'any' | 'password' | 'google') ?? 'any',
        googleSignInAvailable: Boolean(this.env.GOOGLE_CLIENT_ID && this.env.GOOGLE_CLIENT_SECRET),
      };
    });
  }

  /** Session length and allowed sign-in methods (FEAT-08), each change recorded as a security event. */
  private async updateSessionRules(
    tx: Parameters<Parameters<DbService['forTenant']>[1]>[0],
    input: {
      sessionIdleMinutes?: number | null;
      sessionMaxHours?: number | null;
      allowedSignIn?: 'any' | 'password' | 'google';
    },
  ) {
    const was = (
      await tx.query(
        `SELECT session_idle_minutes, session_max_hours, allowed_sign_in FROM tenant_settings FOR UPDATE`,
      )
    ).rows[0];
    if (input.allowedSignIn && input.allowedSignIn !== was.allowed_sign_in) {
      if (
        input.allowedSignIn === 'google' &&
        !(this.env.GOOGLE_CLIENT_ID && this.env.GOOGLE_CLIENT_SECRET)
      )
        throw new DomainError(
          'GOOGLE_SIGN_IN_UNAVAILABLE',
          409,
          'Google sign-in is not available on this platform yet, so it cannot be the only way in',
        );
      // never let the person changing it lock themselves out
      const mine = currentContext()?.signInMethod;
      if (input.allowedSignIn !== 'any' && mine && mine !== input.allowedSignIn)
        throw new DomainError(
          'SIGN_IN_METHOD_MISMATCH',
          409,
          input.allowedSignIn === 'google'
            ? 'Sign in with Google yourself first, then require it for everyone'
            : 'Sign in with your e-mail and password yourself first, then require it for everyone',
        );
    }
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const sets: string[] = [];
    const args: unknown[] = [];
    const set = (col: string, key: string, value: unknown) => {
      if (value === undefined || value === was[col]) return;
      args.push(value);
      sets.push(`${col}=$${args.length}`);
      changes[key] = { from: was[col], to: value };
    };
    set('session_idle_minutes', 'sessionIdleMinutes', input.sessionIdleMinutes);
    set('session_max_hours', 'sessionMaxHours', input.sessionMaxHours);
    set('allowed_sign_in', 'allowedSignIn', input.allowedSignIn);
    if (!sets.length) return;
    await tx.query(`UPDATE tenant_settings SET ${sets.join(', ')}, updated_at=now()`, args);
    await this.audit.record(tx, {
      module: 'org',
      action: 'setting_changed',
      category: 'security',
      entityType: 'tenant_settings',
      summary: 'Sign-in and session rules changed',
      changes,
    });
  }

  async updateSettings(input: {
    negativeStockPolicy?: 'block' | 'warn' | 'allow';
    accountingMethod?: 'accrual' | 'cash';
    costingMethod?: 'weighted_average' | 'fifo' | 'lifo' | 'fefo';
    requireTwoFactor?: boolean;
    sessionIdleMinutes?: number | null;
    sessionMaxHours?: number | null;
    allowedSignIn?: 'any' | 'password' | 'google';
  }) {
    const a = actor();
    await this.db.forTenant(a.tenantId, async (tx) => {
      await this.updateSessionRules(tx, input);
      if (input.requireTwoFactor !== undefined) {
        const was = (await tx.query(`SELECT require_two_factor FROM tenant_settings FOR UPDATE`))
          .rows[0].require_two_factor as boolean;
        if (was !== input.requireTwoFactor) {
          if (input.requireTwoFactor) {
            // never let the person switching it on lock themselves out
            const me = (
              await tx.query(`SELECT totp_enabled_at IS NOT NULL AS on FROM users WHERE id = $1`, [
                a.userId,
              ])
            ).rows[0];
            if (!me?.on)
              throw new DomainError(
                'TWO_FACTOR_NOT_SET_UP',
                409,
                'Turn on two-step check for your own account first, then require it for everyone',
              );
          }
          await tx.query(`UPDATE tenant_settings SET require_two_factor=$1, updated_at=now()`, [
            input.requireTwoFactor,
          ]);
          await this.audit.record(tx, {
            module: 'org',
            action: 'setting_changed',
            category: 'security',
            entityType: 'tenant_settings',
            summary: input.requireTwoFactor
              ? 'Two-step check is now required for everyone in the company'
              : 'Two-step check is no longer required',
            changes: { requireTwoFactor: { from: was, to: input.requireTwoFactor } },
          });
        }
      }
      const before = (
        await tx.query(`SELECT negative_stock_policy FROM tenant_settings FOR UPDATE`)
      ).rows[0].negative_stock_policy;
      if (input.negativeStockPolicy && input.negativeStockPolicy !== before) {
        await tx.query(`UPDATE tenant_settings SET negative_stock_policy=$1, updated_at=now()`, [
          input.negativeStockPolicy,
        ]);
        await this.audit.record(tx, {
          module: 'org',
          action: 'setting_changed',
          category: 'financial',
          entityType: 'tenant_settings',
          summary: 'Negative stock policy changed',
          changes: { negativeStockPolicy: { from: before, to: input.negativeStockPolicy } },
        });
      }
      if (input.costingMethod) {
        const was = (await tx.query(`SELECT costing_method FROM tenant_settings FOR UPDATE`))
          .rows[0].costing_method;
        if (was !== input.costingMethod) {
          // stock already sold keeps its cost; from now on, stock going out is valued the new way
          await tx.query(`UPDATE tenant_settings SET costing_method=$1, updated_at=now()`, [
            input.costingMethod,
          ]);
          await this.audit.record(tx, {
            module: 'org',
            action: 'setting_changed',
            category: 'financial',
            entityType: 'tenant_settings',
            summary: 'Stock costing method changed',
            changes: { costingMethod: { from: was, to: input.costingMethod } },
          });
        }
      }
      if (input.accountingMethod) {
        const was = (await tx.query(`SELECT accounting_method FROM tenant_settings`)).rows[0]
          .accounting_method;
        if (was !== input.accountingMethod) {
          await tx.query(`UPDATE tenant_settings SET accounting_method=$1, updated_at=now()`, [
            input.accountingMethod,
          ]);
          // The books do not change, but every profit figure the business reads from now on does.
          await this.audit.record(tx, {
            module: 'org',
            action: 'setting_changed',
            category: 'financial',
            entityType: 'tenant_settings',
            summary: `Accounting method changed to ${input.accountingMethod} basis`,
            changes: { accountingMethod: { from: was, to: input.accountingMethod } },
          });
        }
      }
    });
  }
}
