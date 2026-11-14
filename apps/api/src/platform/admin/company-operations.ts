import { Inject, Injectable } from '@nestjs/common';
import { DomainError } from '../../common/domain-error.js';
import { PlatformAuditService } from './platform-audit.service.js';
import type { PTx } from './platform-db.service.js';
import type { StaffProfile } from './platform-auth.service.js';

/** A message to send once the change is saved (never before: a message about something that then failed would be a lie). */
export interface Notice {
  to: string;
  subject: string;
  text: string;
  tenantId: string;
}

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

/**
 * The few changes that exist in two routes: done at once by someone allowed to, or done when a second person approves. Written once
 * so both routes do exactly the same thing. Each takes the open transaction, so the change and its record are saved together.
 */
@Injectable()
export class CompanyOperations {
  constructor(@Inject(PlatformAuditService) private readonly audit: PlatformAuditService) {}

  async ownerOf(tx: PTx, companyId: string): Promise<{ email: string; name: string } | null> {
    const r = await tx.query(
      `SELECT u.email, u.name FROM tenant_users tu JOIN users u ON u.id = tu.user_id JOIN roles ro ON ro.id = tu.role_id
        WHERE tu.tenant_id = $1 AND ro.key = 'owner' ORDER BY tu.created_at LIMIT 1`,
      [companyId],
    );
    return r.rows[0] ? { email: r.rows[0].email as string, name: r.rows[0].name as string } : null;
  }

  /** Suspend, reinstate or close. A closed business stays closed. Staying in the same state is refused, so a double click does nothing. */
  async setStatus(
    tx: PTx,
    staff: StaffProfile,
    companyId: string,
    to: 'active' | 'suspended' | 'closed',
    reason: string,
    ip?: string,
  ): Promise<Notice | null> {
    const t = (
      await tx.query(`SELECT name, status FROM tenants WHERE id = $1 FOR UPDATE`, [companyId])
    ).rows[0];
    if (!t) throw fail('NOT_FOUND', 404, 'That business was not found');
    const from = t.status as string;
    if (from === 'closed')
      throw fail(
        'ALREADY_CLOSED',
        409,
        'A closed business cannot be changed. It is closed for good',
      );
    if (from === to)
      throw fail('NO_CHANGE', 409, `This business is already ${to === 'active' ? 'active' : to}`);
    await tx.query(
      `UPDATE tenants SET status = $2, status_reason = $3, status_changed_at = now(), status_changed_by = $4 WHERE id = $1`,
      [companyId, to, to === 'active' ? null : reason, staff.id],
    );
    const verb = to === 'suspended' ? 'Suspended' : to === 'closed' ? 'Closed' : 'Reinstated';
    await this.audit.record(tx, staff, {
      action: `company_${to === 'active' ? 'reinstated' : to}`,
      entityType: 'company',
      entityId: companyId,
      summary: `${verb} ${t.name}. Reason: ${reason}`,
      ip,
    });
    const owner = await this.ownerOf(tx, companyId);
    if (!owner) return null;
    const subject =
      to === 'suspended'
        ? 'Your Barakah Suite account has been suspended'
        : to === 'closed'
          ? 'Your Barakah Suite account has been closed'
          : 'Your Barakah Suite account is active again';
    const text =
      to === 'active'
        ? `Hello ${owner.name},\n\n${t.name} is active again. You and your team can sign in as usual.`
        : `Hello ${owner.name},\n\n${t.name} has been ${to}${to === 'suspended' ? ', so nobody in it can use Barakah Suite for now' : ''}.\n\nIf you think this is a mistake, or you would like to know more, please contact our support team and mention the name of your business.`;
    return { to: owner.email, subject, text, tenantId: companyId };
  }

  /** The person must belong to the business: staff act on a business's people through it, never on a person found by id alone. */
  async member(tx: PTx, companyId: string, userId: string) {
    const r = await tx.query(
      `SELECT u.id, u.email, u.name, u.email_verified_at FROM tenant_users tu JOIN users u ON u.id = tu.user_id
        WHERE tu.tenant_id = $1 AND tu.user_id = $2`,
      [companyId, userId],
    );
    if (!r.rows[0]) throw fail('NOT_FOUND', 404, 'That person is not in this business');
    return {
      id: r.rows[0].id as string,
      email: r.rows[0].email as string,
      name: r.rows[0].name as string,
      confirmed: r.rows[0].email_verified_at !== null,
    };
  }

  /** Turns a person's two-step check off and signs them out everywhere, so they sign in again and set it up afresh. */
  async resetTwoStep(
    tx: PTx,
    staff: StaffProfile,
    companyId: string,
    userId: string,
    reason: string,
    ip?: string,
  ): Promise<Notice> {
    const who = await this.member(tx, companyId, userId);
    const r = await tx.query(
      `UPDATE users SET totp_secret_enc = NULL, totp_enabled_at = NULL, totp_last_step = NULL, recovery_codes = '{}'
        WHERE id = $1 AND totp_enabled_at IS NOT NULL RETURNING id`,
      [userId],
    );
    if (!r.rowCount)
      throw fail('NOT_ENABLED', 409, 'This person has not turned on two-step sign-in');
    await tx.query(
      `UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
    await this.audit.record(tx, staff, {
      action: 'two_step_reset',
      entityType: 'person',
      entityId: userId,
      summary: `Reset two-step sign-in for ${who.email}. Reason: ${reason}`,
      ip,
    });
    return {
      to: who.email,
      subject: 'Two-step sign-in was turned off on your account',
      text: `Hello ${who.name},\n\nBarakah Suite staff turned off two-step sign-in on your account at your request, and signed you out of every device.\n\nSign in, then turn it on again under Profile and security.\n\nIf you did not ask for this, contact our support team straight away.`,
      tenantId: companyId,
    };
  }
}
