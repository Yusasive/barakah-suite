import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { DomainError } from '../../common/domain-error.js';
import { Logger } from '../../logger/logger.js';
import { MailService } from '../../notifications/email.service.js';
import { CompanyOperations } from './company-operations.js';
import type { StaffProfile } from './platform-auth.service.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { PlatformDbService } from './platform-db.service.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);
export const MAX_BULK = 100;
export const MAX_VIEWS = 20;
const TAG = /^[a-z0-9][a-z0-9 _-]{0,29}$/;

/** Saved views (a person's own filters), actions on several businesses at once, and the partner and referral summary. */
@Injectable()
export class PlatformBulkService {
  constructor(
    @Inject(PlatformDbService) private readonly db: PlatformDbService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
    @Inject(CompanyOperations) private readonly ops: CompanyOperations,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(Logger) private readonly log: Logger,
  ) {}

  // ---------------------------------------------------------------- saved views: private to the person who made them

  async views(staff: StaffProfile) {
    return this.db.tx(async (tx) => {
      const r = await tx.query(
        `SELECT id, name, filters FROM platform_saved_views WHERE staff_id = $1 ORDER BY name`,
        [staff.id],
      );
      return {
        views: r.rows.map((x) => ({
          id: x.id as string,
          name: x.name as string,
          filters: x.filters as Record<string, string>,
        })),
      };
    });
  }

  async saveView(staff: StaffProfile, name: string, filters: Record<string, string>) {
    return this.db.tx(async (tx) => {
      const n = Number(
        (
          await tx.query(
            `SELECT count(*)::int AS n FROM platform_saved_views WHERE staff_id = $1`,
            [staff.id],
          )
        ).rows[0].n,
      );
      if (n >= MAX_VIEWS)
        throw fail(
          'TOO_MANY_VIEWS',
          409,
          `You can keep up to ${MAX_VIEWS} saved views. Delete one first`,
        );
      const id = randomUUID();
      try {
        await tx.query(
          `INSERT INTO platform_saved_views (id, staff_id, name, filters) VALUES ($1,$2,$3,$4)`,
          [id, staff.id, name, JSON.stringify(filters)],
        );
      } catch (e) {
        if ((e as { code?: string }).code === '23505')
          throw fail('VIEW_EXISTS', 409, 'You already have a view with that name');
        throw e;
      }
      return { id };
    });
  }

  async deleteView(staff: StaffProfile, id: string) {
    await this.db.tx(async (tx) => {
      const r = await tx.query(`DELETE FROM platform_saved_views WHERE id = $1 AND staff_id = $2`, [
        id,
        staff.id,
      ]);
      if (!r.rowCount) throw fail('NOT_FOUND', 404, 'That view was not found');
    });
  }

  // ---------------------------------------------------------------- several businesses at once

  private async existing(tx: Parameters<Parameters<PlatformDbService['tx']>[0]>[0], ids: string[]) {
    const unique = [...new Set(ids)];
    const r = await tx.query(`SELECT id, name FROM tenants WHERE id = ANY($1::uuid[])`, [unique]);
    if (r.rows.length !== unique.length)
      throw fail('NOT_FOUND', 404, 'One of the selected businesses was not found');
    return r.rows as Array<{ id: string; name: string }>;
  }

  async bulkTag(
    staff: StaffProfile,
    ids: string[],
    tag: string,
    mode: 'add' | 'remove',
    ip?: string,
  ) {
    const t = tag.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!TAG.test(t))
      throw fail(
        'BAD_TAG',
        422,
        `"${tag}" is not a usable tag. Use letters, numbers, spaces, - and _`,
      );
    return this.db.tx(async (tx) => {
      const cos = await this.existing(tx, ids);
      let changed = 0;
      for (const c of cos) {
        if (mode === 'add') {
          const have = Number(
            (
              await tx.query(`SELECT count(*)::int AS n FROM company_tags WHERE company_id = $1`, [
                c.id,
              ])
            ).rows[0].n,
          );
          const r = await tx.query(
            `INSERT INTO company_tags (company_id, tag, added_by) SELECT $1,$2,$3 WHERE $4 < 10 ON CONFLICT DO NOTHING`,
            [c.id, t, staff.id, have],
          );
          changed += r.rowCount ?? 0;
        } else {
          const r = await tx.query(`DELETE FROM company_tags WHERE company_id = $1 AND tag = $2`, [
            c.id,
            t,
          ]);
          changed += r.rowCount ?? 0;
        }
      }
      await this.audit.record(tx, staff, {
        action: 'bulk_tags_changed',
        entityType: 'company',
        summary: `${mode === 'add' ? 'Added' : 'Removed'} the tag "${t}" on ${changed} of ${cos.length} businesses`,
        ip,
      });
      return { selected: cos.length, changed };
    });
  }

  async bulkAssign(staff: StaffProfile, ids: string[], staffId: string | null, ip?: string) {
    return this.db.tx(async (tx) => {
      const cos = await this.existing(tx, ids);
      let who = 'nobody';
      if (staffId) {
        const p = (
          await tx.query(`SELECT name FROM platform_users WHERE id = $1 AND status = 'active'`, [
            staffId,
          ])
        ).rows[0];
        if (!p) throw fail('NOT_FOUND', 404, 'That staff member was not found');
        who = p.name as string;
      }
      for (const c of cos) {
        if (staffId)
          await tx.query(
            `INSERT INTO company_assignments (company_id, staff_id, assigned_by) VALUES ($1,$2,$3)
             ON CONFLICT (company_id) DO UPDATE SET staff_id = EXCLUDED.staff_id, assigned_by = EXCLUDED.assigned_by, assigned_at = now()`,
            [c.id, staffId, staff.id],
          );
        else await tx.query(`DELETE FROM company_assignments WHERE company_id = $1`, [c.id]);
      }
      await this.audit.record(tx, staff, {
        action: 'bulk_assigned',
        entityType: 'company',
        summary: `Gave ${cos.length} businesses to ${who}`,
        ip,
      });
      return { selected: cos.length, changed: cos.length };
    });
  }

  /** A plain message to the owners of the selected businesses. Logged in full in the staff record, once per business. */
  async bulkEmail(staff: StaffProfile, ids: string[], subject: string, text: string, ip?: string) {
    const targets = await this.db.tx(async (tx) => {
      const cos = await this.existing(tx, ids);
      const out: Array<{ tenantId: string; to: string; name: string }> = [];
      for (const c of cos) {
        const o = await this.ops.ownerOf(tx, c.id);
        if (o) out.push({ tenantId: c.id, to: o.email, name: o.name });
      }
      await this.audit.record(tx, staff, {
        action: 'bulk_email_sent',
        entityType: 'company',
        summary: `E-mailed ${out.length} business owners. Subject: ${subject}`,
        ip,
      });
      return out;
    });
    let sent = 0;
    let failed = 0;
    for (const t of targets) {
      try {
        await this.mail.send(
          {
            to: t.to,
            kind: 'notification',
            token: '',
            subject,
            text: `Hello ${t.name},\n\n${text}`,
          },
          { tenantId: t.tenantId },
        );
        sent += 1;
      } catch (e) {
        failed += 1;
        this.log.error({ err: e }, 'could not send a bulk message');
      }
    }
    return { selected: ids.length, sent, failed, withoutOwner: ids.length - targets.length };
  }

  // ---------------------------------------------------------------- partners and referrals

  async partners() {
    return this.db.tx(async (tx) => {
      const r = await tx.query(
        `WITH sums AS (
           SELECT referral_code AS code, count(DISTINCT tenant_id)::int AS paying,
                  coalesce(sum(amount_paid), 0)::text AS paid, coalesce(sum(partner_amount), 0)::text AS owed
             FROM settlements WHERE referral_code IS NOT NULL GROUP BY referral_code)
         SELECT t.referral_code AS code, count(*)::int AS businesses, max(t.created_at) AS latest,
                coalesce(s.paying, 0) AS paying, coalesce(s.paid, '0') AS paid, coalesce(s.owed, '0') AS owed
           FROM tenants t LEFT JOIN sums s ON s.code = t.referral_code
          WHERE t.referral_code IS NOT NULL AND t.referral_code <> ''
          GROUP BY t.referral_code, s.paying, s.paid, s.owed
          ORDER BY businesses DESC, code LIMIT 200`,
      );
      return {
        partners: r.rows.map((x) => ({
          code: x.code as string,
          businesses: x.businesses as number,
          paying: x.paying as number,
          totalPaid: x.paid as string,
          partnerShare: x.owed as string,
          latestSignup: (x.latest as Date).toISOString(),
        })),
      };
    });
  }
}
