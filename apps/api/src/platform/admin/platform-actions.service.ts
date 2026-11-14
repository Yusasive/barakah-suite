import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AuthService } from '../../auth/auth.service.js';
import { BillingService } from '../../billing/billing.service.js';
import { DomainError } from '../../common/domain-error.js';
import { Logger } from '../../logger/logger.js';
import { MailService } from '../../notifications/email.service.js';
import { OrgService } from '../../org/org.service.js';
import { CompanyOperations, type Notice } from './company-operations.js';
import type { StaffProfile } from './platform-auth.service.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { type PTx, PlatformDbService } from './platform-db.service.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);
const dayOf = (d: Date) =>
  d.toLocaleDateString('en-NG', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Africa/Lagos',
  });

export const normaliseTag = (t: string) => t.trim().toLowerCase().replace(/\s+/g, ' ');
export const TAG_PATTERN = /^[a-z0-9][a-z0-9 _-]{0,29}$/;
const MAX_TAGS = 10;

/**
 * What staff do to a business from its page. Every method records what was done and why in the staff record, and anything that
 * changes what a business or a person experiences tells them by e-mail once it has been saved. Permission is checked by the caller.
 */
@Injectable()
export class PlatformActionsService {
  constructor(
    @Inject(PlatformDbService) private readonly db: PlatformDbService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
    @Inject(CompanyOperations) private readonly ops: CompanyOperations,
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(OrgService) private readonly org: OrgService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(Logger) private readonly log: Logger,
  ) {}

  private async send(n: Notice | null) {
    if (!n) return;
    try {
      await this.mail.send(
        { to: n.to, kind: 'notification', token: '', subject: n.subject, text: n.text },
        { tenantId: n.tenantId },
      );
    } catch (e) {
      this.log.error({ err: e }, 'could not send a staff-action notice');
    }
  }

  private async nameOf(tx: PTx, id: string): Promise<string> {
    const r = (await tx.query(`SELECT name FROM tenants WHERE id = $1`, [id])).rows[0];
    if (!r) throw fail('NOT_FOUND', 404, 'That business was not found');
    return r.name as string;
  }

  /** Records the action and tells the owner what changed, after the change itself has been saved. */
  private async recordAndTell(
    staff: StaffProfile,
    companyId: string,
    action: string,
    summary: (name: string) => string,
    notice?: (owner: { name: string }, name: string) => { subject: string; text: string },
    ip?: string,
  ) {
    const n = await this.db.tx(async (tx) => {
      const name = await this.nameOf(tx, companyId);
      await this.audit.record(tx, staff, {
        action,
        entityType: 'company',
        entityId: companyId,
        summary: summary(name),
        ip,
      });
      if (!notice) return null;
      const owner = await this.ops.ownerOf(tx, companyId);
      if (!owner) return null;
      const m = notice(owner, name);
      return {
        to: owner.email,
        subject: m.subject,
        text: m.text,
        tenantId: companyId,
      } satisfies Notice;
    });
    await this.send(n);
  }

  // ------------------------------------------------------------------ suspend and reinstate

  async setStatus(
    staff: StaffProfile,
    id: string,
    to: 'suspended' | 'active',
    reason: string,
    ip?: string,
  ) {
    const n = await this.db.tx((tx) => this.ops.setStatus(tx, staff, id, to, reason, ip));
    await this.send(n);
  }

  // ------------------------------------------------------------------ the subscription

  async extendTrial(staff: StaffProfile, id: string, days: number, reason: string, ip?: string) {
    const r = await this.billing.staffExtendTrial(staff.id, id, days);
    await this.recordAndTell(
      staff,
      id,
      'trial_extended',
      (n) =>
        `Extended the trial of ${n} by ${days} day${days === 1 ? '' : 's'}, to ${dayOf(r.trialEndsAt)}. Reason: ${reason}`,
      (o, n) => ({
        subject: 'Your Barakah Suite trial has been extended',
        text: `Hello ${o.name},\n\nWe have extended the free trial for ${n}. It now runs until ${dayOf(r.trialEndsAt)}.`,
      }),
      ip,
    );
    return { trialEndsAt: r.trialEndsAt.toISOString() };
  }

  async grantFreePeriod(
    staff: StaffProfile,
    id: string,
    days: number,
    reason: string,
    ip?: string,
  ) {
    const r = await this.billing.staffGrantFreePeriod(staff.id, id, days);
    await this.recordAndTell(
      staff,
      id,
      'free_period_granted',
      (n) =>
        `Granted ${n} ${days} free day${days === 1 ? '' : 's'}, paid until ${dayOf(r.periodEnd)}. Reason: ${reason}`,
      (o, n) => ({
        subject: 'Free time added to your Barakah Suite plan',
        text: `Hello ${o.name},\n\nWe have added ${days} free day${days === 1 ? '' : 's'} to ${n}. Your plan now runs until ${dayOf(r.periodEnd)}.`,
      }),
      ip,
    );
    return { periodEnd: r.periodEnd.toISOString() };
  }

  async changePlan(
    staff: StaffProfile,
    id: string,
    planKey: string,
    when: 'now' | 'renewal',
    reason: string,
    ip?: string,
  ) {
    const r = await this.billing.staffChangePlan(staff.id, id, planKey, when);
    await this.recordAndTell(
      staff,
      id,
      'plan_changed',
      (n) =>
        `${when === 'now' ? 'Changed' : 'Scheduled a change of'} the plan of ${n} from ${r.from} to ${r.planName}${when === 'renewal' ? ' at renewal' : ''}. Reason: ${reason}`,
      (o, n) => ({
        subject: 'Your Barakah Suite plan has changed',
        text: `Hello ${o.name},\n\n${n} ${when === 'now' ? 'is now on' : 'will move to'} the ${r.planName} plan${when === 'renewal' ? ' at your next renewal' : ''}. You have not been charged for this change.`,
      }),
      ip,
    );
    return { planName: r.planName };
  }

  async cancel(
    staff: StaffProfile,
    id: string,
    when: 'now' | 'period_end',
    reason: string,
    ip?: string,
  ) {
    const r = await this.billing.staffCancel(staff.id, id, when);
    await this.recordAndTell(
      staff,
      id,
      'subscription_cancelled',
      (n) =>
        `Cancelled the subscription of ${n}${r.immediate ? ' now' : ' at the end of the paid period'}. Reason: ${reason}`,
      (o, n) => ({
        subject: 'Your Barakah Suite subscription has been cancelled',
        text: `Hello ${o.name},\n\nThe subscription for ${n} has been cancelled${r.immediate ? '' : ', and will end when your paid period ends'}. If this is a surprise, please contact our support team.`,
      }),
      ip,
    );
    return { immediate: r.immediate };
  }

  async reactivate(staff: StaffProfile, id: string, reason: string, ip?: string) {
    await this.billing.staffReactivate(staff.id, id);
    await this.recordAndTell(
      staff,
      id,
      'subscription_reactivated',
      (n) => `Reactivated the subscription of ${n}. Reason: ${reason}`,
      (o, n) => ({
        subject: 'Your Barakah Suite subscription is back',
        text: `Hello ${o.name},\n\nThe subscription for ${n} is active again.`,
      }),
      ip,
    );
  }

  async recordOfflinePayment(
    staff: StaffProfile,
    id: string,
    input: {
      planKey: string;
      period: 'monthly' | 'yearly';
      amountKobo?: bigint;
      bankReference: string;
      paidAt?: Date;
    },
    note: string | undefined,
    ip?: string,
  ) {
    const r = await this.billing.staffRecordOfflinePayment(staff.id, id, input);
    await this.recordAndTell(
      staff,
      id,
      'offline_payment_recorded',
      (n) =>
        `Recorded a bank transfer for ${n}: ${r.invoiceNumber}, ${r.planName} (${input.period}), reference ${input.bankReference}, ${r.total} kobo${r.differsFromListPrice ? ' (not the list price)' : ''}, paid until ${dayOf(r.periodEnd)}.${note ? ` Note: ${note}` : ''}`,
      (o, n) => ({
        subject: 'We have received your payment',
        text: `Hello ${o.name},\n\nThank you. We have recorded your payment for ${n} (${r.invoiceNumber}). Your ${r.planName} plan now runs until ${dayOf(r.periodEnd)}.`,
      }),
      ip,
    );
    return { invoiceNumber: r.invoiceNumber, periodEnd: r.periodEnd.toISOString() };
  }

  // ------------------------------------------------------------------ support: the people in a business

  async unlockPerson(staff: StaffProfile, companyId: string, userId: string, ip?: string) {
    await this.db.tx(async (tx) => {
      const who = await this.ops.member(tx, companyId, userId);
      await tx.query(`UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = $1`, [
        userId,
      ]);
      await this.audit.record(tx, staff, {
        action: 'person_unlocked',
        entityType: 'person',
        entityId: userId,
        summary: `Unlocked ${who.email}`,
        ip,
      });
    });
  }

  async signOutPerson(staff: StaffProfile, companyId: string, userId: string, ip?: string) {
    return this.db.tx(async (tx) => {
      const who = await this.ops.member(tx, companyId, userId);
      const r = await tx.query(
        `UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId],
      );
      await this.audit.record(tx, staff, {
        action: 'person_signed_out',
        entityType: 'person',
        entityId: userId,
        summary: `Signed ${who.email} out of ${r.rowCount} device${r.rowCount === 1 ? '' : 's'}`,
        ip,
      });
      return { devices: r.rowCount ?? 0 };
    });
  }

  async resendVerification(staff: StaffProfile, companyId: string, userId: string, ip?: string) {
    const email = await this.db.tx(async (tx) => {
      const who = await this.ops.member(tx, companyId, userId);
      if (who.confirmed)
        throw fail('ALREADY_CONFIRMED', 409, 'This person has already confirmed their e-mail');
      await this.audit.record(tx, staff, {
        action: 'verification_resent',
        entityType: 'person',
        entityId: userId,
        summary: `Sent the confirmation e-mail again to ${who.email}`,
        ip,
      });
      return who.email;
    });
    await this.auth.resendVerification(email);
  }

  async resendInvitation(
    staff: StaffProfile,
    companyId: string,
    invitationId: string,
    ip?: string,
  ) {
    const r = await this.org.staffResendInvitation(companyId, invitationId);
    await this.db.tx((tx) =>
      this.audit.record(tx, staff, {
        action: 'invitation_resent',
        entityType: 'company',
        entityId: companyId,
        summary: `Sent the invitation to ${r.email} again`,
        ip,
      }),
    );
  }

  // ------------------------------------------------------------------ notes, tags, follow-ups, who looks after it

  async addNote(staff: StaffProfile, id: string, body: string, ip?: string) {
    return this.db.tx(async (tx) => {
      const name = await this.nameOf(tx, id);
      const nid = randomUUID();
      await tx.query(
        `INSERT INTO company_notes (id, company_id, staff_id, staff_name, body) VALUES ($1,$2,$3,$4,$5)`,
        [nid, id, staff.id, staff.name, body],
      );
      // the note's words stay in the note; the record says only that one was added
      await this.audit.record(tx, staff, {
        action: 'note_added',
        entityType: 'company',
        entityId: id,
        summary: `Added a note to ${name}`,
        ip,
      });
      return { id: nid };
    });
  }

  /** Replaces the whole set of tags, so adding and removing are the same action. */
  async setTags(staff: StaffProfile, id: string, wanted: string[], ip?: string) {
    const tags = [...new Set(wanted.map(normaliseTag).filter(Boolean))];
    if (tags.length > MAX_TAGS)
      throw fail('TOO_MANY_TAGS', 422, `A business can have at most ${MAX_TAGS} tags`);
    for (const t of tags)
      if (!TAG_PATTERN.test(t))
        throw fail(
          'BAD_TAG',
          422,
          `"${t}" is not a usable tag. Use letters, numbers, spaces, - and _, up to 30 characters`,
        );
    return this.db.tx(async (tx) => {
      const name = await this.nameOf(tx, id);
      const have = (
        await tx.query(`SELECT tag FROM company_tags WHERE company_id = $1`, [id])
      ).rows.map((r) => r.tag as string);
      const add = tags.filter((t) => !have.includes(t));
      const drop = have.filter((t) => !tags.includes(t));
      if (drop.length)
        await tx.query(`DELETE FROM company_tags WHERE company_id = $1 AND tag = ANY($2::text[])`, [
          id,
          drop,
        ]);
      for (const t of add)
        await tx.query(`INSERT INTO company_tags (company_id, tag, added_by) VALUES ($1,$2,$3)`, [
          id,
          t,
          staff.id,
        ]);
      if (add.length || drop.length)
        await this.audit.record(tx, staff, {
          action: 'tags_changed',
          entityType: 'company',
          entityId: id,
          summary: `Tags of ${name}: ${[...add.map((t) => `added ${t}`), ...drop.map((t) => `removed ${t}`)].join(', ')}`,
          ip,
        });
      return { tags };
    });
  }

  async addFollowup(
    staff: StaffProfile,
    id: string,
    input: { dueOn: string; note: string; assignedTo?: string | null },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const name = await this.nameOf(tx, id);
      if (input.assignedTo) await this.assertStaff(tx, input.assignedTo);
      const fid = randomUUID();
      await tx.query(
        `INSERT INTO company_followups (id, company_id, due_on, note, assigned_to, created_by) VALUES ($1,$2,$3,$4,$5,$6)`,
        [fid, id, input.dueOn, input.note, input.assignedTo ?? staff.id, staff.id],
      );
      await this.audit.record(tx, staff, {
        action: 'followup_added',
        entityType: 'company',
        entityId: id,
        summary: `Added a follow-up for ${name}, due ${input.dueOn}`,
        ip,
      });
      return { id: fid };
    });
  }

  async completeFollowup(staff: StaffProfile, id: string, followupId: string, ip?: string) {
    await this.db.tx(async (tx) => {
      const name = await this.nameOf(tx, id);
      const r = await tx.query(
        `UPDATE company_followups SET done_at = now(), done_by = $3 WHERE id = $1 AND company_id = $2 AND done_at IS NULL RETURNING id`,
        [followupId, id, staff.id],
      );
      if (!r.rowCount)
        throw fail('NOT_FOUND', 404, 'That follow-up was not found, or is already done');
      await this.audit.record(tx, staff, {
        action: 'followup_done',
        entityType: 'company',
        entityId: id,
        summary: `Marked a follow-up for ${name} as done`,
        ip,
      });
    });
  }

  private async assertStaff(tx: PTx, staffId: string) {
    const r = await tx.query(`SELECT 1 FROM platform_users WHERE id = $1 AND status = 'active'`, [
      staffId,
    ]);
    if (!r.rowCount) throw fail('NOT_FOUND', 404, 'That staff member was not found');
  }

  async setAssignee(staff: StaffProfile, id: string, staffId: string | null, ip?: string) {
    await this.db.tx(async (tx) => {
      const name = await this.nameOf(tx, id);
      if (staffId === null) {
        await tx.query(`DELETE FROM company_assignments WHERE company_id = $1`, [id]);
        await this.audit.record(tx, staff, {
          action: 'assignee_removed',
          entityType: 'company',
          entityId: id,
          summary: `Nobody looks after ${name} now`,
          ip,
        });
        return;
      }
      await this.assertStaff(tx, staffId);
      await tx.query(
        `INSERT INTO company_assignments (company_id, staff_id, assigned_by) VALUES ($1,$2,$3)
         ON CONFLICT (company_id) DO UPDATE SET staff_id = EXCLUDED.staff_id, assigned_by = EXCLUDED.assigned_by, assigned_at = now()`,
        [id, staffId, staff.id],
      );
      const who = (await tx.query(`SELECT name FROM platform_users WHERE id = $1`, [staffId]))
        .rows[0].name as string;
      await this.audit.record(tx, staff, {
        action: 'assignee_set',
        entityType: 'company',
        entityId: id,
        summary: `${who} now looks after ${name}`,
        ip,
      });
    });
  }
}
