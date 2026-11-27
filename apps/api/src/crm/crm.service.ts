import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type {
  activitySchema,
  convertLeadSchema,
  leadSchema,
  leadSourceSchema,
  leadStageSchema,
  updateLeadSchema,
  updateLeadSourceSchema,
} from '@barakah/contracts';
import { fail, lagosDate } from '../accounting/shared.js';
import { SalesService } from '../accounting/sales.service.js';
import { phoneDigits } from '../accounting/contacts.service.js';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../common/clock.js';
import { DomainError } from '../common/domain-error.js';
import { DbService, type Tx } from '../db/db.service.js';
import { MailService } from '../notifications/email.service.js';
import type { TableDoc } from '../reports/table-doc.js';
import { readLeadsCsv } from './crm.import.js';
import {
  koboToNaira,
  looksScientific,
  normalizePhoneE164,
  STAGE_ORDER,
  type Stage,
  toCsv,
  weighted,
  winRateBps,
} from './crm.logic.js';

export interface CrmActor {
  tenantId: string;
  userId: string;
}

const DEFAULT_SOURCES = ['Referral', 'Social media', 'Walk-in', 'Website', 'Agent'];
const isUnique = (e: unknown, constraint: string) =>
  (e as { code?: string; constraint?: string })?.code === '23505' &&
  (e as { constraint?: string }).constraint === constraint;

const LEAD_SELECT = `
  SELECT l.*, l.expected_close_date::text AS expected_close_date_text,
         COALESCE(c.name, l.prospect_name) AS display_name,
         COALESCE(c.phone, l.prospect_phone) AS display_phone,
         COALESCE(c.email, l.prospect_email) AS display_email,
         s.name AS source_name, u.name AS owner_name
    FROM leads l
    LEFT JOIN contacts c ON c.id = l.contact_id
    LEFT JOIN lead_sources s ON s.id = l.source_id
    LEFT JOIN users u ON u.id = l.owner_id`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const leadView = (x: any) => ({
  id: x.id as string,
  title: x.title as string,
  contactId: (x.contact_id as string | null) ?? null,
  name: x.display_name as string,
  phone: (x.display_phone as string | null) ?? null,
  phoneE164: normalizePhoneE164(x.display_phone as string | null),
  email: (x.display_email as string | null) ?? null,
  sourceId: (x.source_id as string | null) ?? null,
  sourceName: (x.source_name as string | null) ?? null,
  stage: x.stage as Stage,
  expectedValue: String(x.expected_value),
  expectedCloseDate: (x.expected_close_date_text as string | null) ?? null,
  ownerId: (x.owner_id as string | null) ?? null,
  ownerName: (x.owner_name as string | null) ?? null,
  lostReason: (x.lost_reason as string | null) ?? null,
  notes: (x.notes as string | null) ?? null,
  stageChangedAt: new Date(x.stage_changed_at).toISOString(),
  convertedInvoiceId: (x.converted_invoice_id as string | null) ?? null,
  convertedAt: x.converted_at ? new Date(x.converted_at).toISOString() : null,
  createdAt: new Date(x.created_at).toISOString(),
});

@Injectable()
export class CrmService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(SalesService) private readonly sales: SalesService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  private today() {
    return lagosDate(this.clock.now());
  }

  private async companyName(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(`SELECT name FROM tenants WHERE id=$1`, [tenantId]);
      return (r.rows[0]?.name as string) ?? 'Company';
    });
  }

  // ---------------------------------------------------------------- lead sources (CRM-002)

  private async ensureSources(tx: Tx, tenantId: string) {
    const n = await tx.query(`SELECT COUNT(*)::int AS c FROM lead_sources`);
    if (Number(n.rows[0]!.c) > 0) return;
    for (const name of DEFAULT_SOURCES) {
      await tx.query(
        `INSERT INTO lead_sources (id, tenant_id, name) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
        [randomUUID(), tenantId, name],
      );
    }
  }

  async listSources(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      await this.ensureSources(tx, tenantId);
      const r = await tx.query(
        `SELECT s.id, s.name, s.is_active, (SELECT COUNT(*)::int FROM leads l WHERE l.source_id = s.id) AS leads
           FROM lead_sources s ORDER BY s.is_active DESC, lower(s.name)`,
      );
      return {
        sources: r.rows.map((x) => ({
          id: x.id as string,
          name: x.name as string,
          isActive: x.is_active as boolean,
          leads: Number(x.leads),
        })),
      };
    });
  }

  async createSource(a: CrmActor, i: z.infer<typeof leadSourceSchema>) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const id = randomUUID();
        await tx.query(`INSERT INTO lead_sources (id, tenant_id, name) VALUES ($1,$2,$3)`, [
          id,
          a.tenantId,
          i.name.trim(),
        ]);
        return { id, name: i.name.trim(), isActive: true, leads: 0 };
      });
    } catch (e) {
      if (isUnique(e, 'lead_sources_name_live'))
        throw fail('DUPLICATE_SOURCE', 409, 'A lead source with this name already exists');
      throw e;
    }
  }

  async updateSource(a: CrmActor, id: string, i: z.infer<typeof updateLeadSourceSchema>) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const cur = (await tx.query(`SELECT * FROM lead_sources WHERE id=$1 FOR UPDATE`, [id]))
          .rows[0];
        if (!cur) throw fail('SOURCE_NOT_FOUND', 404, 'Lead source not found');
        await tx.query(`UPDATE lead_sources SET name=$2, is_active=$3 WHERE id=$1`, [
          id,
          i.name?.trim() ?? cur.name,
          i.isActive ?? cur.is_active,
        ]);
        return {
          id,
          name: i.name?.trim() ?? (cur.name as string),
          isActive: i.isActive ?? cur.is_active,
        };
      });
    } catch (e) {
      if (isUnique(e, 'lead_sources_name_live'))
        throw fail('DUPLICATE_SOURCE', 409, 'A lead source with this name already exists');
      throw e;
    }
  }

  // ---------------------------------------------------------------- leads (CRM-003)

  private async checkRefs(tx: Tx, i: { contactId?: string | null; sourceId?: string | null }) {
    if (i.contactId) {
      const c = await tx.query(`SELECT 1 FROM contacts WHERE id=$1 AND is_active`, [i.contactId]);
      if (!c.rowCount)
        throw fail('CONTACT_NOT_FOUND', 422, 'That contact was not found or is inactive');
    }
    if (i.sourceId) {
      const s = await tx.query(`SELECT 1 FROM lead_sources WHERE id=$1 AND is_active`, [
        i.sourceId,
      ]);
      if (!s.rowCount) throw fail('SOURCE_NOT_FOUND', 422, 'That lead source was not found');
    }
  }

  async listLeads(
    tenantId: string,
    q: { stage?: string; ownerId?: string; sourceId?: string; search?: string; limit?: number },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const s = q.search?.trim();
      const r = await tx.query(
        `${LEAD_SELECT}
          WHERE ($1::text IS NULL OR l.stage = $1)
            AND ($2::uuid IS NULL OR l.owner_id = $2)
            AND ($3::uuid IS NULL OR l.source_id = $3)
            AND ($4::text IS NULL OR l.title ILIKE '%' || $4 || '%' OR COALESCE(c.name, l.prospect_name) ILIKE '%' || $4 || '%')
          ORDER BY l.stage_changed_at DESC, l.id
          LIMIT $5`,
        [
          q.stage ?? null,
          q.ownerId ?? null,
          q.sourceId ?? null,
          s || null,
          Math.min(q.limit ?? 500, 500),
        ],
      );
      return { leads: r.rows.map(leadView) };
    });
  }

  private async getLeadIn(tx: Tx, id: string) {
    const r = await tx.query(`${LEAD_SELECT} WHERE l.id=$1`, [id]);
    if (!r.rows[0]) throw fail('LEAD_NOT_FOUND', 404, 'Lead not found');
    return leadView(r.rows[0]);
  }

  getLead(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, (tx) => this.getLeadIn(tx, id));
  }

  async createLead(a: CrmActor, i: z.infer<typeof leadSchema>) {
    if (!i.contactId && !i.prospectName?.trim())
      throw fail('PROSPECT_REQUIRED', 422, 'Choose a contact or enter the prospect’s name');
    if (i.prospectPhone && looksScientific(i.prospectPhone))
      throw fail(
        'INVALID_PHONE',
        422,
        'That phone number looks like a spreadsheet number. Type it in full',
      );
    return this.db.forTenant(a.tenantId, async (tx) => {
      await this.checkRefs(tx, i);
      const id = randomUUID();
      const stage = i.stage ?? 'new';
      if (stage === 'lost')
        throw fail('LOST_REASON', 422, 'Say why the lead was lost by moving it to Lost');
      await tx.query(
        `INSERT INTO leads (id, tenant_id, title, contact_id, prospect_name, prospect_phone, prospect_email, source_id,
                            stage, expected_value, expected_close_date, owner_id, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          id,
          a.tenantId,
          i.title.trim(),
          i.contactId ?? null,
          i.contactId ? null : i.prospectName!.trim(),
          i.contactId ? null : (i.prospectPhone ?? null),
          i.contactId ? null : (i.prospectEmail ?? null),
          i.sourceId ?? null,
          stage,
          i.expectedValue ?? '0',
          i.expectedCloseDate ?? null,
          i.ownerId === undefined ? a.userId : i.ownerId,
          i.notes?.trim() || null,
          a.userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'crm',
        action: 'lead_created',
        entityType: 'lead',
        entityId: id,
        summary: `Lead “${i.title.trim()}” created`,
      });
      return this.getLeadIn(tx, id);
    });
  }

  async updateLead(a: CrmActor, id: string, i: z.infer<typeof updateLeadSchema>) {
    if (i.prospectPhone && looksScientific(i.prospectPhone))
      throw fail(
        'INVALID_PHONE',
        422,
        'That phone number looks like a spreadsheet number. Type it in full',
      );
    return this.db.forTenant(a.tenantId, async (tx) => {
      const cur = (await tx.query(`SELECT * FROM leads WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (!cur) throw fail('LEAD_NOT_FOUND', 404, 'Lead not found');
      if (cur.converted_at)
        throw fail(
          'LEAD_CONVERTED',
          409,
          'This lead has been converted to a customer and can no longer be edited',
        );
      await this.checkRefs(tx, i);
      const contactId = i.contactId === undefined ? cur.contact_id : i.contactId;
      const prospectName =
        i.prospectName === undefined ? cur.prospect_name : i.prospectName.trim() || null;
      if (!contactId && !prospectName)
        throw fail('PROSPECT_REQUIRED', 422, 'Choose a contact or enter the prospect’s name');
      await tx.query(
        `UPDATE leads SET title=$2, contact_id=$3, prospect_name=$4, prospect_phone=$5, prospect_email=$6, source_id=$7,
                expected_value=$8, expected_close_date=$9, owner_id=$10, notes=$11, updated_at=now()
          WHERE id=$1`,
        [
          id,
          i.title?.trim() ?? cur.title,
          contactId,
          contactId ? null : prospectName,
          contactId
            ? null
            : i.prospectPhone === undefined
              ? cur.prospect_phone
              : i.prospectPhone || null,
          contactId
            ? null
            : i.prospectEmail === undefined
              ? cur.prospect_email
              : i.prospectEmail || null,
          i.sourceId === undefined ? cur.source_id : i.sourceId,
          i.expectedValue ?? cur.expected_value,
          i.expectedCloseDate === undefined ? cur.expected_close_date : i.expectedCloseDate,
          i.ownerId === undefined ? cur.owner_id : i.ownerId,
          i.notes === undefined ? cur.notes : i.notes.trim() || null,
        ],
      );
      await this.audit.record(tx, {
        module: 'crm',
        action: 'lead_updated',
        entityType: 'lead',
        entityId: id,
        summary: `Lead “${i.title?.trim() ?? cur.title}” updated`,
      });
      return this.getLeadIn(tx, id);
    });
  }

  async setStage(a: CrmActor, id: string, i: z.infer<typeof leadStageSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const cur = (await tx.query(`SELECT * FROM leads WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (!cur) throw fail('LEAD_NOT_FOUND', 404, 'Lead not found');
      if (cur.converted_at)
        throw fail('LEAD_CONVERTED', 409, 'This lead has been converted and its stage is final');
      if (i.stage === 'lost' && !i.lostReason?.trim())
        throw new DomainError('LOST_REASON', 422, 'Say why the lead was lost', [
          { path: 'lostReason', message: 'Required', code: 'required' },
        ]);
      await tx.query(
        `UPDATE leads SET stage=$2, lost_reason=$3, stage_changed_at=now(), updated_at=now() WHERE id=$1`,
        [id, i.stage, i.stage === 'lost' ? i.lostReason!.trim() : null],
      );
      await this.audit.record(tx, {
        module: 'crm',
        action: 'lead_stage_changed',
        entityType: 'lead',
        entityId: id,
        summary: `Lead “${cur.title}” moved from ${cur.stage} to ${i.stage}`,
        changes: { stage: { from: cur.stage, to: i.stage } },
      });
      return this.getLeadIn(tx, id);
    });
  }

  /**
   * CRM-004: a won lead becomes a customer and, optionally, a draft invoice for its expected value.
   * One transaction: the customer, the invoice and the link back to the lead are saved together or not at all.
   */
  async convertLead(a: CrmActor, id: string, i: z.infer<typeof convertLeadSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const lead = (await tx.query(`SELECT * FROM leads WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (!lead) throw fail('LEAD_NOT_FOUND', 404, 'Lead not found');
      if (lead.converted_at)
        throw fail('ALREADY_CONVERTED', 409, 'This lead has already been converted');
      if (lead.stage !== 'won')
        throw fail('NOT_WON', 409, 'Only a won lead can be converted. Move it to Won first');
      const createInvoice = i.createInvoice ?? true;
      const value = BigInt(lead.expected_value);
      if (createInvoice && value <= 0n)
        throw fail(
          'NO_VALUE',
          422,
          'Set an expected value on the lead before creating an invoice, or convert without one',
        );

      // The customer: the linked contact, an existing person with the same phone, e-mail or name, or a new contact.
      let contactId = lead.contact_id as string | null;
      if (!contactId) {
        const found = await tx.query(
          `SELECT id FROM contacts
            WHERE ($1::text IS NOT NULL AND phone_digits = $1)
               OR ($2::text IS NOT NULL AND lower(email) = lower($2))
               OR lower(btrim(name)) = lower(btrim($3::text))
            ORDER BY created_at LIMIT 1`,
          [phoneDigits(lead.prospect_phone), lead.prospect_email ?? null, lead.prospect_name],
        );
        contactId = (found.rows[0]?.id as string | undefined) ?? null;
      }
      if (contactId) {
        await tx.query(`UPDATE contacts SET is_customer=true, updated_at=now() WHERE id=$1`, [
          contactId,
        ]);
      } else {
        contactId = randomUUID();
        await tx.query(
          `INSERT INTO contacts (id, tenant_id, name, email, phone, phone_digits, phone_e164, is_customer, is_supplier, owner_id, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,true,false,$8,$9)`,
          [
            contactId,
            a.tenantId,
            lead.prospect_name,
            lead.prospect_email ?? null,
            lead.prospect_phone ?? null,
            phoneDigits(lead.prospect_phone),
            normalizePhoneE164(lead.prospect_phone),
            lead.owner_id ?? null,
            a.userId,
          ],
        );
      }

      let invoiceId: string | null = null;
      if (createInvoice) {
        const inv = (await this.sales.createDraftIn(tx, a, {
          contactId,
          issueDate: this.today(),
          notes: `From lead: ${lead.title}`,
          lines: [
            {
              description: i.description?.trim() || (lead.title as string),
              quantity: '1',
              unitPrice: value.toString(),
              taxRateBp: i.taxRateBp ?? 0,
            },
          ],
        })) as { id: string };
        invoiceId = inv.id;
      }

      await tx.query(
        `UPDATE leads SET contact_id=$2, prospect_name=NULL, prospect_phone=NULL, prospect_email=NULL,
                converted_invoice_id=$3, converted_at=now(), updated_at=now() WHERE id=$1`,
        [id, contactId, invoiceId],
      );
      await this.audit.record(tx, {
        module: 'crm',
        action: 'lead_converted',
        entityType: 'lead',
        entityId: id,
        summary: `Lead “${lead.title}” converted to a customer${invoiceId ? ' with a draft invoice' : ''}`,
      });
      return { leadId: id, contactId, invoiceId };
    });
  }

  // ---------------------------------------------------------------- activities (CRM-005)

  async listActivities(
    tenantId: string,
    q: {
      status?: 'open' | 'done' | 'overdue';
      leadId?: string;
      contactId?: string;
      ownerId?: string;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT a.*, l.title AS lead_title, c.name AS contact_name, u.name AS owner_name
           FROM crm_activities a
           LEFT JOIN leads l ON l.id = a.lead_id
           LEFT JOIN contacts c ON c.id = a.contact_id
           LEFT JOIN users u ON u.id = a.owner_id
          WHERE ($1::text IS NULL
                 OR ($1 = 'open' AND a.completed_at IS NULL)
                 OR ($1 = 'done' AND a.completed_at IS NOT NULL)
                 OR ($1 = 'overdue' AND a.completed_at IS NULL AND a.due_at < now()))
            AND ($2::uuid IS NULL OR a.lead_id = $2)
            AND ($3::uuid IS NULL OR a.contact_id = $3)
            AND ($4::uuid IS NULL OR a.owner_id = $4)
          ORDER BY (a.completed_at IS NOT NULL), a.due_at
          LIMIT 300`,
        [q.status ?? null, q.leadId ?? null, q.contactId ?? null, q.ownerId ?? null],
      );
      const now = Date.now();
      return {
        activities: r.rows.map((x) => ({
          id: x.id as string,
          kind: x.kind as 'call' | 'meeting' | 'task',
          subject: x.subject as string,
          dueAt: new Date(x.due_at).toISOString(),
          completedAt: x.completed_at ? new Date(x.completed_at).toISOString() : null,
          overdue: !x.completed_at && new Date(x.due_at).getTime() < now,
          leadId: (x.lead_id as string | null) ?? null,
          leadTitle: (x.lead_title as string | null) ?? null,
          contactId: (x.contact_id as string | null) ?? null,
          contactName: (x.contact_name as string | null) ?? null,
          ownerId: (x.owner_id as string | null) ?? null,
          ownerName: (x.owner_name as string | null) ?? null,
          notes: (x.notes as string | null) ?? null,
        })),
      };
    });
  }

  async createActivity(a: CrmActor, i: z.infer<typeof activitySchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      if (i.leadId && !(await tx.query(`SELECT 1 FROM leads WHERE id=$1`, [i.leadId])).rowCount)
        throw fail('LEAD_NOT_FOUND', 422, 'Lead not found');
      if (
        i.contactId &&
        !(await tx.query(`SELECT 1 FROM contacts WHERE id=$1`, [i.contactId])).rowCount
      )
        throw fail('CONTACT_NOT_FOUND', 422, 'Contact not found');
      const id = randomUUID();
      await tx.query(
        `INSERT INTO crm_activities (id, tenant_id, kind, subject, due_at, lead_id, contact_id, owner_id, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          id,
          a.tenantId,
          i.kind,
          i.subject.trim(),
          i.dueAt,
          i.leadId ?? null,
          i.contactId ?? null,
          i.ownerId === undefined ? a.userId : i.ownerId,
          i.notes?.trim() || null,
          a.userId,
        ],
      );
      return { id };
    });
  }

  async completeActivity(a: CrmActor, id: string, done: boolean) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `UPDATE crm_activities SET completed_at = CASE WHEN $2 THEN now() ELSE NULL END WHERE id=$1 RETURNING id`,
        [id, done],
      );
      if (!r.rowCount) throw fail('ACTIVITY_NOT_FOUND', 404, 'Activity not found');
      return { id, done };
    });
  }

  /** Sends a direct e-mail message to a lead and logs it as a completed CRM activity. */
  async emailLead(a: CrmActor, id: string, i: { subject: string; message: string }) {
    const lead = await this.getLead(a.tenantId, id);
    if (!lead.email) {
      throw fail(
        'LEAD_NO_EMAIL',
        422,
        'This lead has no e-mail address. Edit the lead to add one first.',
      );
    }
    const subject = i.subject.trim();
    const message = i.message.trim();
    const sent = await this.mail.send(
      {
        to: lead.email,
        subject,
        text: message,
        kind: 'notification',
        token: '',
      },
      { tenantId: a.tenantId, userId: a.userId },
    );
    if (!sent) {
      throw fail(
        'EMAIL_SEND_FAILED',
        502,
        'Could not send e-mail to this lead. Check your mail configuration and try again.',
      );
    }
    await this.db.forTenant(a.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO crm_activities (id, tenant_id, kind, subject, due_at, completed_at, lead_id, contact_id, owner_id, notes, created_by)
         VALUES ($1,$2,'task',$3,now(),now(),$4,$5,$6,$7,$8)`,
        [
          randomUUID(),
          a.tenantId,
          `Email: ${subject}`.slice(0, 180),
          lead.id,
          lead.contactId,
          a.userId,
          message.slice(0, 1000),
          a.userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'crm',
        action: 'lead_emailed',
        entityType: 'lead',
        entityId: lead.id,
        summary: `Emailed lead ${lead.title} (${lead.email}): ${subject}`,
      });
    });
    return { sent: true, to: lead.email };
  }

  /** The numbers on top of the CRM page, and the overdue count for the dashboard. */
  async summary(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const l = await tx.query(
        `SELECT COUNT(*) FILTER (WHERE stage NOT IN ('won','lost'))::int AS open_leads,
                COALESCE(SUM(expected_value) FILTER (WHERE stage NOT IN ('won','lost')), 0) AS open_value,
                COUNT(*) FILTER (WHERE stage = 'won' AND stage_changed_at >= date_trunc('month', now()))::int AS won_month
           FROM leads`,
      );
      const act = await tx.query(
        `SELECT COUNT(*) FILTER (WHERE completed_at IS NULL AND due_at < now())::int AS overdue,
                COUNT(*) FILTER (WHERE completed_at IS NULL)::int AS open
           FROM crm_activities`,
      );
      return {
        openLeads: Number(l.rows[0]!.open_leads),
        openValue: String(l.rows[0]!.open_value),
        wonThisMonth: Number(l.rows[0]!.won_month),
        overdueActivities: Number(act.rows[0]!.overdue),
        openActivities: Number(act.rows[0]!.open),
      };
    });
  }

  // ---------------------------------------------------------------- import / export (CRM-006)

  async importLeadsCsv(a: CrmActor, i: { csv: string; commit: boolean }) {
    let read: ReturnType<typeof readLeadsCsv>;
    try {
      read = readLeadsCsv(i.csv);
    } catch (e) {
      if (e instanceof RangeError) throw fail('BAD_CSV', 422, e.message);
      throw e;
    }
    return this.db.forTenant(a.tenantId, async (tx) => {
      const ok = read.rows.filter((r) => r.status === 'ok' && r.data);
      if (i.commit && ok.length) {
        await this.ensureSources(tx, a.tenantId);
        const sources = new Map<string, string>();
        for (const s of (
          await tx.query(`SELECT id, lower(btrim(name)) AS n FROM lead_sources WHERE is_active`)
        ).rows)
          sources.set(s.n as string, s.id as string);
        for (const r of ok) {
          const d = r.data!;
          let sourceId: string | null = null;
          if (d.sourceName) {
            const k = d.sourceName.toLowerCase();
            sourceId = sources.get(k) ?? null;
            if (!sourceId) {
              sourceId = randomUUID();
              await tx.query(`INSERT INTO lead_sources (id, tenant_id, name) VALUES ($1,$2,$3)`, [
                sourceId,
                a.tenantId,
                d.sourceName,
              ]);
              sources.set(k, sourceId);
            }
          }
          await tx.query(
            `INSERT INTO leads (id, tenant_id, title, prospect_name, prospect_phone, prospect_email, source_id, stage,
                                expected_value, expected_close_date, owner_id, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)`,
            [
              randomUUID(),
              a.tenantId,
              d.title,
              d.prospectName,
              d.prospectPhone ?? null,
              d.prospectEmail ?? null,
              sourceId,
              d.stage,
              d.expectedValue.toString(),
              d.expectedCloseDate ?? null,
              a.userId,
            ],
          );
        }
        await this.audit.record(tx, {
          module: 'crm',
          action: 'leads_imported',
          category: 'data',
          summary: `${ok.length} lead${ok.length === 1 ? '' : 's'} imported from a file`,
        });
      }
      return {
        committed: i.commit && ok.length > 0,
        imported: i.commit ? ok.length : 0,
        willAdd: ok.length,
        skipped: read.rows.length - ok.length,
        ignoredColumns: read.ignoredColumns,
        rows: read.rows.map((r) => ({
          line: r.line,
          title: r.title,
          status: r.status,
          reason: r.reason ?? null,
        })),
      };
    });
  }

  async exportLeadsCsv(a: CrmActor) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(`${LEAD_SELECT} ORDER BY l.created_at`);
      await this.audit.record(tx, {
        module: 'crm',
        action: 'leads_exported',
        category: 'data',
        summary: `Exported ${r.rows.length} leads to CSV`,
      });
      return toCsv(
        [
          'Title',
          'Name',
          'Phone',
          'Email',
          'Source',
          'Stage',
          'Expected value (NGN)',
          'Expected close date',
          'Owner',
        ],
        r.rows
          .map(leadView)
          .map((l) => [
            l.title,
            l.name,
            l.phoneE164 ?? l.phone,
            l.email,
            l.sourceName,
            l.stage,
            koboToNaira(BigInt(l.expectedValue)),
            l.expectedCloseDate,
            l.ownerName,
          ]),
      );
    });
  }

  async exportContactsCsv(a: CrmActor) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT c.*, u.name AS owner_name FROM contacts c LEFT JOIN users u ON u.id = c.owner_id ORDER BY lower(c.name)`,
      );
      await this.audit.record(tx, {
        module: 'crm',
        action: 'contacts_exported',
        category: 'data',
        summary: `Exported ${r.rows.length} contacts to CSV`,
      });
      return toCsv(
        [
          'Name',
          'Type',
          'Contact person',
          'Phone',
          'Email',
          'Address',
          'Customer',
          'Supplier',
          'Tags',
          'Owner',
          'Notes',
        ],
        r.rows.map((c) => [
          c.name as string,
          c.contact_type as string,
          c.contact_person as string | null,
          (c.phone_e164 as string | null) ?? (c.phone as string | null),
          c.email as string | null,
          c.address as string | null,
          c.is_customer ? 'yes' : 'no',
          c.is_supplier ? 'yes' : 'no',
          ((c.tags as string[]) ?? []).join('; '),
          c.owner_name as string | null,
          c.notes as string | null,
        ]),
      );
    });
  }

  // ---------------------------------------------------------------- reports (CRM-008)

  async pipeline(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT stage, COUNT(*)::int AS n, COALESCE(SUM(expected_value), 0) AS value FROM leads GROUP BY stage`,
      );
      const by = new Map(r.rows.map((x) => [x.stage as Stage, x]));
      let totalValue = 0n;
      let totalWeighted = 0n;
      const stages = STAGE_ORDER.map((stage) => {
        const x = by.get(stage);
        const value = BigInt(x?.value ?? 0);
        const w = weighted(value, stage);
        if (stage !== 'lost') {
          totalValue += value;
          totalWeighted += w;
        }
        return {
          stage,
          count: Number(x?.n ?? 0),
          value: value.toString(),
          weightedValue: w.toString(),
        };
      });
      return {
        stages,
        totalValue: totalValue.toString(),
        totalWeightedValue: totalWeighted.toString(),
      };
    });
  }

  async conversion(tenantId: string, q: { by: 'owner' | 'source'; from?: string; to?: string }) {
    return this.db.forTenant(tenantId, async (tx) => {
      const key =
        q.by === 'owner' ? `COALESCE(u.name, 'Unassigned')` : `COALESCE(s.name, 'No source')`;
      const r = await tx.query(
        `SELECT ${key} AS label,
                COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE l.stage = 'won')::int AS won,
                COUNT(*) FILTER (WHERE l.stage = 'lost')::int AS lost,
                COUNT(*) FILTER (WHERE l.stage NOT IN ('won','lost'))::int AS open,
                COALESCE(SUM(l.expected_value) FILTER (WHERE l.stage = 'won'), 0) AS won_value
           FROM leads l
           LEFT JOIN users u ON u.id = l.owner_id
           LEFT JOIN lead_sources s ON s.id = l.source_id
          WHERE ($1::date IS NULL OR l.created_at >= $1::date)
            AND ($2::date IS NULL OR l.created_at < ($2::date + 1))
          GROUP BY 1 ORDER BY won_value DESC, label`,
        [q.from ?? null, q.to ?? null],
      );
      return {
        by: q.by,
        rows: r.rows.map((x) => ({
          label: x.label as string,
          total: Number(x.total),
          won: Number(x.won),
          lost: Number(x.lost),
          open: Number(x.open),
          wonValue: String(x.won_value),
          winRateBps: winRateBps(Number(x.won), Number(x.lost)),
        })),
      };
    });
  }

  async conversionDoc(
    tenantId: string,
    q: { by: 'owner' | 'source'; from?: string; to?: string },
  ): Promise<TableDoc> {
    const [company, data] = await Promise.all([
      this.companyName(tenantId),
      this.conversion(tenantId, q),
    ]);
    return {
      slug: `crm-conversion-by-${q.by}`,
      company,
      title: `Lead conversion by ${q.by}`,
      subtitle: q.from || q.to ? `${q.from ?? 'start'} to ${q.to ?? 'today'}` : 'All leads',
      columns: [
        { key: 'label', label: q.by === 'owner' ? 'Owner' : 'Source', weight: 2 },
        { key: 'total', label: 'Leads', kind: 'int', weight: 1 },
        { key: 'won', label: 'Won', kind: 'int', weight: 1 },
        { key: 'lost', label: 'Lost', kind: 'int', weight: 1 },
        { key: 'open', label: 'Open', kind: 'int', weight: 1 },
        { key: 'wonValue', label: 'Won value', kind: 'money', weight: 1.5 },
        { key: 'winRate', label: 'Win rate', weight: 1 },
      ],
      rows: data.rows.map((r) => ({
        cells: {
          ...r,
          winRate: r.winRateBps === null ? '—' : `${(r.winRateBps / 100).toFixed(1)}%`,
        },
      })),
    };
  }

  /**
   * Sales rep performance report: leads handled, leads won, customers converted,
   * and invoiced + collected income from those converted customers (per staff member).
   */
  async staffPerformance(
    tenantId: string,
    q: { ownerId?: string; from?: string; to?: string } = {},
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `WITH rep_leads AS (
           SELECT l.owner_id,
                  COALESCE(u.name, 'Unassigned') AS owner_name,
                  COUNT(*)::int AS total_leads,
                  COUNT(*) FILTER (WHERE l.stage NOT IN ('won','lost'))::int AS open_leads,
                  COUNT(*) FILTER (WHERE l.stage = 'won')::int AS won_leads,
                  COUNT(*) FILTER (WHERE l.stage = 'lost')::int AS lost_leads,
                  COUNT(DISTINCT l.contact_id) FILTER (WHERE l.converted_at IS NOT NULL)::int AS converted_customers,
                  COALESCE(SUM(l.expected_value) FILTER (WHERE l.stage = 'won'), 0) AS won_value,
                  COALESCE(
                    ARRAY_AGG(DISTINCT l.contact_id) FILTER (WHERE l.converted_at IS NOT NULL AND l.contact_id IS NOT NULL),
                    ARRAY[]::uuid[]
                  ) AS contact_ids,
                  COALESCE(
                    ARRAY_AGG(DISTINCT l.converted_invoice_id) FILTER (WHERE l.converted_invoice_id IS NOT NULL),
                    ARRAY[]::uuid[]
                  ) AS invoice_ids
             FROM leads l
             LEFT JOIN users u ON u.id = l.owner_id
            WHERE ($1::uuid IS NULL OR l.owner_id = $1)
              AND ($2::date IS NULL OR l.created_at >= $2::date)
              AND ($3::date IS NULL OR l.created_at < ($3::date + 1))
            GROUP BY l.owner_id, u.name
         )
         SELECT rl.owner_id,
                rl.owner_name,
                rl.total_leads,
                rl.open_leads,
                rl.won_leads,
                rl.lost_leads,
                rl.converted_customers,
                rl.won_value,
                COALESCE(inv.invoiced_income, 0) AS invoiced_income,
                COALESCE(inv.collected_income, 0) AS collected_income
           FROM rep_leads rl
           LEFT JOIN LATERAL (
             SELECT COALESCE(SUM(si.total), 0) AS invoiced_income,
                    COALESCE(SUM(al.paid), 0) AS collected_income
               FROM sales_invoices si
               LEFT JOIN LATERAL (
                 SELECT COALESCE(SUM(a.amount), 0) AS paid
                   FROM allocations a
                  WHERE a.invoice_id = si.id AND a.source_type = 'receipt'
               ) al ON true
              WHERE si.status = 'issued'
                AND (si.id = ANY(rl.invoice_ids) OR si.contact_id = ANY(rl.contact_ids))
                AND ($2::date IS NULL OR si.issue_date >= $2::date)
                AND ($3::date IS NULL OR si.issue_date <= $3::date)
           ) inv ON true
          ORDER BY invoiced_income DESC, rl.won_value DESC, rl.owner_name`,
        [q.ownerId ?? null, q.from ?? null, q.to ?? null],
      );

      const rows = r.rows.map((x) => ({
        ownerId: (x.owner_id as string | null) ?? null,
        name: x.owner_name as string,
        totalLeads: Number(x.total_leads),
        openLeads: Number(x.open_leads),
        wonLeads: Number(x.won_leads),
        lostLeads: Number(x.lost_leads),
        convertedCustomers: Number(x.converted_customers),
        wonValue: String(x.won_value),
        invoicedIncome: String(x.invoiced_income),
        collectedIncome: String(x.collected_income),
        winRateBps: winRateBps(Number(x.won_leads), Number(x.lost_leads)),
      }));

      const totals = rows.reduce(
        (acc, row) => ({
          totalLeads: acc.totalLeads + row.totalLeads,
          wonLeads: acc.wonLeads + row.wonLeads,
          convertedCustomers: acc.convertedCustomers + row.convertedCustomers,
          wonValue: acc.wonValue + BigInt(row.wonValue),
          invoicedIncome: acc.invoicedIncome + BigInt(row.invoicedIncome),
          collectedIncome: acc.collectedIncome + BigInt(row.collectedIncome),
        }),
        {
          totalLeads: 0,
          wonLeads: 0,
          convertedCustomers: 0,
          wonValue: 0n,
          invoicedIncome: 0n,
          collectedIncome: 0n,
        },
      );

      return {
        rows,
        totals: {
          totalLeads: totals.totalLeads,
          wonLeads: totals.wonLeads,
          convertedCustomers: totals.convertedCustomers,
          wonValue: totals.wonValue.toString(),
          invoicedIncome: totals.invoicedIncome.toString(),
          collectedIncome: totals.collectedIncome.toString(),
        },
      };
    });
  }

  async staffPerformanceDoc(
    tenantId: string,
    q: { ownerId?: string; from?: string; to?: string },
  ): Promise<TableDoc> {
    const [company, data] = await Promise.all([
      this.companyName(tenantId),
      this.staffPerformance(tenantId, q),
    ]);
    return {
      slug: 'crm-staff-performance',
      company,
      title: 'CRM sales rep performance',
      subtitle: q.from || q.to ? `${q.from ?? 'start'} to ${q.to ?? 'today'}` : 'All time',
      columns: [
        { key: 'name', label: 'Sales rep', weight: 2 },
        { key: 'totalLeads', label: 'Leads', kind: 'int', weight: 1 },
        { key: 'wonLeads', label: 'Won', kind: 'int', weight: 1 },
        { key: 'convertedCustomers', label: 'Customers', kind: 'int', weight: 1 },
        { key: 'wonValue', label: 'Won value', kind: 'money', weight: 1.5 },
        { key: 'invoicedIncome', label: 'Invoiced income', kind: 'money', weight: 1.5 },
        { key: 'collectedIncome', label: 'Collected', kind: 'money', weight: 1.5 },
        { key: 'winRate', label: 'Win rate', weight: 1 },
      ],
      rows: data.rows.map((r) => ({
        cells: {
          ...r,
          winRate: r.winRateBps === null ? '—' : `${(r.winRateBps / 100).toFixed(1)}%`,
        },
      })),
    };
  }

  // ---------------------------------------------------------------- prospects (potential customers -> leads)

  async listProspects(
    tenantId: string,
    q: {
      search?: string;
      sourceId?: string;
      ownerId?: string;
      status?: 'pending' | 'converted' | 'all';
    } = {},
  ) {
    const status = q.status ?? 'pending';
    const term = q.search?.trim() ? `%${q.search.trim().replace(/[%_\\]/g, '\\$&')}%` : null;
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT p.*, s.name AS source_name, u.name AS owner_name, l.title AS lead_title
           FROM crm_prospects p
           LEFT JOIN lead_sources s ON s.id = p.source_id
           LEFT JOIN users u ON u.id = p.owner_id
           LEFT JOIN leads l ON l.id = p.converted_lead_id
          WHERE ($1::text = 'all'
                 OR ($1::text = 'pending' AND p.converted_at IS NULL)
                 OR ($1::text = 'converted' AND p.converted_at IS NOT NULL))
            AND ($2::uuid IS NULL OR p.source_id = $2)
            AND ($3::uuid IS NULL OR p.owner_id = $3)
            AND ($4::text IS NULL OR p.name ILIKE $4 OR p.company ILIKE $4 OR p.phone ILIKE $4 OR p.email ILIKE $4)
          ORDER BY p.converted_at NULLS FIRST, p.created_at DESC
          LIMIT 300`,
        [status, q.sourceId ?? null, q.ownerId ?? null, term],
      );
      const counts = (
        await tx.query(
          `SELECT COUNT(*) FILTER (WHERE converted_at IS NULL)::int AS pending,
                  COUNT(*) FILTER (WHERE converted_at IS NOT NULL)::int AS converted
             FROM crm_prospects`,
        )
      ).rows[0]!;
      return {
        counts: { pending: Number(counts.pending), converted: Number(counts.converted) },
        prospects: r.rows.map((x) => ({
          id: x.id as string,
          name: x.name as string,
          company: (x.company as string | null) ?? null,
          phone: (x.phone as string | null) ?? null,
          phoneE164: normalizePhoneE164(x.phone as string | null),
          email: (x.email as string | null) ?? null,
          sourceId: (x.source_id as string | null) ?? null,
          sourceName: (x.source_name as string | null) ?? null,
          ownerId: (x.owner_id as string | null) ?? null,
          ownerName: (x.owner_name as string | null) ?? null,
          notes: (x.notes as string | null) ?? null,
          convertedLeadId: (x.converted_lead_id as string | null) ?? null,
          convertedLeadTitle: (x.lead_title as string | null) ?? null,
          convertedAt: x.converted_at ? new Date(x.converted_at).toISOString() : null,
          createdAt: new Date(x.created_at).toISOString(),
        })),
      };
    });
  }

  async createProspect(
    a: CrmActor,
    i: {
      name: string;
      company?: string | null;
      phone?: string | null;
      email?: string | null;
      sourceId?: string | null;
      ownerId?: string | null;
      notes?: string | null;
    },
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const id = randomUUID();
      await tx.query(
        `INSERT INTO crm_prospects (id, tenant_id, name, company, phone, email, source_id, owner_id, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          id,
          a.tenantId,
          i.name.trim(),
          i.company?.trim() || null,
          i.phone?.trim() || null,
          i.email?.trim().toLowerCase() || null,
          i.sourceId || null,
          i.ownerId === undefined ? a.userId : i.ownerId,
          i.notes?.trim() || null,
          a.userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'crm',
        action: 'prospect_created',
        entityType: 'crm_prospect',
        entityId: id,
        summary: `Added prospect: ${i.name.trim()}`,
      });
      return { id };
    });
  }

  async updateProspect(
    a: CrmActor,
    id: string,
    i: {
      name?: string;
      company?: string | null;
      phone?: string | null;
      email?: string | null;
      sourceId?: string | null;
      ownerId?: string | null;
      notes?: string | null;
    },
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `UPDATE crm_prospects
            SET name = COALESCE($2, name),
                company = CASE WHEN $3::boolean THEN $4 ELSE company END,
                phone = CASE WHEN $5::boolean THEN $6 ELSE phone END,
                email = CASE WHEN $7::boolean THEN $8 ELSE email END,
                source_id = CASE WHEN $9::boolean THEN $10 ELSE source_id END,
                owner_id = CASE WHEN $11::boolean THEN $12 ELSE owner_id END,
                notes = CASE WHEN $13::boolean THEN $14 ELSE notes END,
                updated_at = now()
          WHERE id = $1
          RETURNING id`,
        [
          id,
          i.name !== undefined ? i.name.trim() : null,
          i.company !== undefined,
          i.company?.trim() || null,
          i.phone !== undefined,
          i.phone?.trim() || null,
          i.email !== undefined,
          i.email?.trim().toLowerCase() || null,
          i.sourceId !== undefined,
          i.sourceId || null,
          i.ownerId !== undefined,
          i.ownerId || null,
          i.notes !== undefined,
          i.notes?.trim() || null,
        ],
      );
      if (!r.rowCount) throw fail('PROSPECT_NOT_FOUND', 404, 'Prospect not found');
      return { id };
    });
  }

  async deleteProspect(a: CrmActor, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(`DELETE FROM crm_prospects WHERE id=$1 RETURNING name`, [id]);
      if (!r.rowCount) throw fail('PROSPECT_NOT_FOUND', 404, 'Prospect not found');
      await this.audit.record(tx, {
        module: 'crm',
        action: 'prospect_deleted',
        entityType: 'crm_prospect',
        entityId: id,
        summary: `Deleted prospect: ${r.rows[0]!.name}`,
      });
      return { deleted: true };
    });
  }

  /** Converts a potential customer (prospect) into a qualified sales lead in the pipeline. */
  async convertProspectToLead(
    a: CrmActor,
    id: string,
    i: {
      title: string;
      sourceId?: string | null;
      expectedValue?: string;
      expectedCloseDate?: string | null;
      ownerId?: string | null;
      notes?: string | null;
    },
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const p = (await tx.query(`SELECT * FROM crm_prospects WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!p) throw fail('PROSPECT_NOT_FOUND', 404, 'Prospect not found');
      if (p.converted_at)
        throw fail('ALREADY_CONVERTED', 409, 'This prospect has already been converted to a lead');

      const leadId = randomUUID();
      const displayName = p.company ? `${p.name} (${p.company})` : (p.name as string);
      await tx.query(
        `INSERT INTO leads
           (id, tenant_id, title, prospect_name, prospect_phone, prospect_email, source_id, stage,
            expected_value, expected_close_date, owner_id, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'new',$8,$9,$10,$11,$12)`,
        [
          leadId,
          a.tenantId,
          i.title.trim(),
          displayName.slice(0, 200),
          (p.phone as string | null) ?? null,
          (p.email as string | null) ?? null,
          i.sourceId !== undefined ? i.sourceId || null : ((p.source_id as string | null) ?? null),
          i.expectedValue ?? '0',
          i.expectedCloseDate || null,
          i.ownerId !== undefined ? i.ownerId || null : ((p.owner_id as string | null) ?? a.userId),
          i.notes?.trim() || (p.notes as string | null) || null,
          a.userId,
        ],
      );

      await tx.query(
        `UPDATE crm_prospects SET converted_lead_id=$2, converted_at=now(), updated_at=now() WHERE id=$1`,
        [id, leadId],
      );

      await this.audit.record(tx, {
        module: 'crm',
        action: 'prospect_converted',
        entityType: 'crm_prospect',
        entityId: id,
        summary: `Converted prospect "${p.name}" into lead "${i.title.trim()}"`,
      });
      return { prospectId: id, leadId };
    });
  }
}
