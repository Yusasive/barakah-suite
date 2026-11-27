import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { contactSchema, updateContactSchema } from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../common/clock.js';
import { DomainError } from '../common/domain-error.js';
import { DbService, type Tx } from '../db/db.service.js';
import { looksScientific, normalizePhoneE164 } from '../crm/crm.logic.js';
import { readContactsCsv } from './contacts.import.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

/** Digits only, with Nigeria's +234 and leading 0 treated alike, so "+234 803 123 4567" and "0803-123-4567" are one number. */
export function phoneDigits(p: string | undefined | null): string | null {
  if (!p) return null;
  let d = p.replace(/\D/g, '');
  if (d.startsWith('234') && d.length === 13) d = `0${d.slice(3)}`;
  return d.length >= 7 ? d : null;
}

/** The chart of accounts, for choosing where a cost or income belongs. Postable accounts only, with their type. */
export async function listAccounts(
  db: DbService,
  tenantId: string,
  q: { type?: string; active?: boolean },
) {
  return db.forTenant(tenantId, async (tx) => {
    const r = await tx.query(
      `SELECT id, code, name, type, subtype, is_active FROM accounts
        WHERE ($1::text IS NULL OR type = $1) AND ($2::boolean IS NULL OR is_active = $2) ORDER BY code`,
      [q.type ?? null, q.active ?? null],
    );
    return {
      accounts: r.rows.map((x) => ({
        id: x.id as string,
        code: x.code as string,
        name: x.name as string,
        type: x.type as string,
        subtype: x.subtype as string | null,
        isActive: x.is_active as boolean,
      })),
    };
  });
}

/** The ledger balance of one contact's receivable: positive means they owe us, negative means we hold their credit. */
export async function receivableBalance(tx: Tx, contactId: string, upTo?: string): Promise<bigint> {
  const r = await tx.query(
    `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS bal
       FROM journal_lines jl
       JOIN account_mappings am ON am.account_id = jl.account_id AND am.key = 'AR_CONTROL'
       JOIN journal_entries je ON je.id = jl.entry_id
      WHERE jl.contact_id = $1 AND ($2::date IS NULL OR je.entry_date <= $2::date)`,
    [contactId, upTo ?? null],
  );
  return BigInt(r.rows[0].bal);
}

/** The ledger balance of one contact's payable: positive means we owe them, negative means they hold our prepayment. */
export async function payableBalance(tx: Tx, contactId: string, upTo?: string): Promise<bigint> {
  const r = await tx.query(
    `SELECT COALESCE(SUM(jl.credit - jl.debit), 0) AS bal FROM journal_lines jl
       JOIN account_mappings am ON am.account_id = jl.account_id AND am.key = 'AP_CONTROL'
       JOIN journal_entries je ON je.id = jl.entry_id
      WHERE jl.contact_id = $1 AND ($2::date IS NULL OR je.entry_date <= $2::date)`,
    [contactId, upTo ?? null],
  );
  return BigInt(r.rows[0].bal);
}

const view = (c: any) => ({
  id: c.id,
  name: c.name,
  contactPerson: c.contact_person,
  email: c.email,
  phone: c.phone,
  address: c.address,
  taxId: c.tax_id,
  category: c.category ?? null,
  contactType: (c.contact_type as 'person' | 'company' | undefined) ?? 'company',
  tags: (c.tags as string[] | undefined) ?? [],
  notes: c.notes ?? null,
  ownerId: c.owner_id ?? null,
  phoneE164: c.phone_e164 ?? null,
  isCustomer: c.is_customer,
  isSupplier: c.is_supplier,
  creditLimit: c.credit_limit === null ? null : String(c.credit_limit),
  paymentTermsDays: c.payment_terms_days,
  isActive: c.is_active,
  createdAt: c.created_at,
});

const locationView = (x: Record<string, any>) => ({
  id: x.id as string,
  label: x.label as string,
  address: (x.address as string | null) ?? null,
  phone: (x.phone as string | null) ?? null,
  contactPerson: (x.contact_person as string | null) ?? null,
  isActive: x.is_active as boolean,
});

@Injectable()
export class ContactsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /** People who look like the same contact: same name, phone number or e-mail (ACC-024). */
  private async similar(
    tx: Tx,
    i: { name?: string; phone?: string; email?: string },
    excludeId?: string,
  ) {
    const r = await tx.query(
      `SELECT id, name, phone, email FROM contacts
        WHERE ($4::uuid IS NULL OR id <> $4)
          AND (lower(btrim(name)) = lower(btrim($1::text)) OR ($2::text IS NOT NULL AND phone_digits = $2) OR ($3::text IS NOT NULL AND lower(email) = lower($3)))
        LIMIT 5`,
      [i.name ?? null, phoneDigits(i.phone), i.email ?? null, excludeId ?? null],
    );
    return r.rows as Array<{
      id: string;
      name: string;
      phone: string | null;
      email: string | null;
    }>;
  }

  async create(tenantId: string, userId: string, i: z.infer<typeof contactSchema>) {
    return this.db.forTenant(tenantId, async (tx) => {
      const isCustomer = i.isCustomer ?? !i.isSupplier;
      const isSupplier = i.isSupplier ?? false;
      if (!isCustomer && !isSupplier)
        throw fail('NO_ROLE', 422, 'A contact must be a customer, a supplier or both');
      if (i.phone && looksScientific(i.phone))
        throw fail(
          'INVALID_PHONE',
          422,
          'That phone number looks like a spreadsheet number (such as 7.04E+13). Type it in full',
        );
      if (!i.force) {
        const dup = await this.similar(tx, i);
        if (dup.length)
          throw new DomainError(
            'DUPLICATE_CONTACT',
            409,
            'A similar contact already exists. Open it, or confirm to create another',
            dup.map((d) => ({ path: 'name', message: `${d.name} (${d.id})`, code: 'DUPLICATE' })),
          );
      }
      const id = randomUUID();
      await tx.query(
        `INSERT INTO contacts (id, tenant_id, name, contact_person, email, phone, phone_digits, address, tax_id, is_customer, is_supplier, credit_limit, payment_terms_days, created_by, category, contact_type, tags, notes, owner_id, phone_e164)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
        [
          id,
          tenantId,
          i.name.trim(),
          i.contactPerson ?? null,
          i.email ?? null,
          i.phone ?? null,
          phoneDigits(i.phone),
          i.address ?? null,
          i.taxId ?? null,
          isCustomer,
          isSupplier,
          i.creditLimit ?? null,
          i.paymentTermsDays ?? 14,
          userId,
          i.category?.trim() || null,
          i.contactType ?? 'company',
          [...new Set((i.tags ?? []).map((t) => t.trim()).filter(Boolean))],
          i.notes?.trim() || null,
          i.ownerId ?? null,
          normalizePhoneE164(i.phone),
        ],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'contact_created',
        entityType: 'contact',
        entityId: id,
        summary: `Contact ${i.name.trim()} created`,
      });
      return this.getIn(tx, id);
    });
  }

  /**
   * Adds many customers or suppliers from a spreadsheet saved as CSV. Always checks the whole file first; with commit=false it only
   * reports what would happen, so the person sees problems before anything is saved. People who look like someone already in the book
   * (same name, phone or e-mail) are skipped, never doubled up. Bad rows are skipped and named; the rest are added together or not at all.
   */
  async importCsv(
    tenantId: string,
    userId: string,
    i: { csv: string; kind: 'customer' | 'supplier'; commit: boolean },
  ) {
    let read: ReturnType<typeof readContactsCsv>;
    try {
      read = readContactsCsv(i.csv);
    } catch (e) {
      if (e instanceof RangeError) throw fail('BAD_CSV', 422, e.message);
      throw e;
    }
    return this.db.forTenant(tenantId, async (tx) => {
      for (const r of read.rows) {
        if (r.status !== 'ok' || !r.data) continue;
        const dup = await this.similar(tx, r.data);
        if (dup.length) {
          r.status = 'duplicate';
          r.reason = `${dup[0]!.name} is already in your ${i.kind}s`;
        }
      }
      const ok = read.rows.filter((r) => r.status === 'ok');
      if (i.commit) {
        for (const r of ok) {
          const d = r.data!;
          await tx.query(
            `INSERT INTO contacts (id, tenant_id, name, contact_person, email, phone, phone_digits, address, tax_id, is_customer, is_supplier, payment_terms_days, created_by, phone_e164, contact_type, tags, notes)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
            [
              randomUUID(),
              tenantId,
              d.name.trim(),
              d.contactPerson ?? null,
              d.email ?? null,
              d.phone ?? null,
              phoneDigits(d.phone),
              d.address ?? null,
              d.taxId ?? null,
              i.kind === 'customer',
              i.kind === 'supplier',
              d.paymentTermsDays ?? 14,
              userId,
              normalizePhoneE164(d.phone),
              d.contactType ?? 'company',
              d.tags ?? [],
              d.notes ?? null,
            ],
          );
        }
        if (ok.length)
          await this.audit.record(tx, {
            module: 'accounting',
            action: 'contacts_imported',
            entityType: 'contact',
            summary: `${ok.length} ${i.kind}${ok.length === 1 ? '' : 's'} imported from a file`,
          });
      }
      return {
        committed: i.commit,
        willAdd: ok.length,
        skipped: read.rows.length - ok.length,
        ignoredColumns: read.ignoredColumns,
        rows: read.rows.map((r) => ({
          line: r.line,
          name: r.name || null,
          status: r.status,
          reason: r.reason ?? null,
        })),
      };
    });
  }

  async update(tenantId: string, id: string, i: z.infer<typeof updateContactSchema>) {
    return this.db.forTenant(tenantId, async (tx) => {
      const cur = (await tx.query(`SELECT * FROM contacts WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (!cur) throw fail('CONTACT_NOT_FOUND', 404, 'Contact not found');
      const { force, ...rest } = i;
      if (rest.phone && looksScientific(rest.phone))
        throw fail(
          'INVALID_PHONE',
          422,
          'That phone number looks like a spreadsheet number (such as 7.04E+13). Type it in full',
        );
      if (!force && (rest.name || rest.phone || rest.email)) {
        const dup = await this.similar(
          tx,
          { name: rest.name, phone: rest.phone, email: rest.email },
          id,
        );
        if (dup.length)
          throw new DomainError(
            'DUPLICATE_CONTACT',
            409,
            'A similar contact already exists',
            dup.map((d) => ({ path: 'name', message: `${d.name} (${d.id})`, code: 'DUPLICATE' })),
          );
      }
      const next = {
        name: rest.name?.trim() ?? cur.name,
        contact_person: rest.contactPerson ?? cur.contact_person,
        email: rest.email ?? cur.email,
        phone: rest.phone ?? cur.phone,
        address: rest.address ?? cur.address,
        tax_id: rest.taxId ?? cur.tax_id,
        category: rest.category === undefined ? cur.category : rest.category?.trim() || null,
        is_customer: rest.isCustomer ?? cur.is_customer,
        is_supplier: rest.isSupplier ?? cur.is_supplier,
        credit_limit: rest.creditLimit === undefined ? cur.credit_limit : rest.creditLimit,
        payment_terms_days: rest.paymentTermsDays ?? cur.payment_terms_days,
        is_active: rest.isActive ?? cur.is_active,
        contact_type: rest.contactType ?? cur.contact_type,
        tags:
          rest.tags === undefined
            ? cur.tags
            : [...new Set(rest.tags.map((t) => t.trim()).filter(Boolean))],
        notes: rest.notes === undefined ? cur.notes : rest.notes?.trim() || null,
        owner_id: rest.ownerId === undefined ? cur.owner_id : rest.ownerId,
      };
      if (!next.is_customer && !next.is_supplier)
        throw fail('NO_ROLE', 422, 'A contact must be a customer, a supplier or both');
      await tx.query(
        `UPDATE contacts SET name=$2, contact_person=$3, email=$4, phone=$5, phone_digits=$6, address=$7, tax_id=$8, is_customer=$9, is_supplier=$10, credit_limit=$11, payment_terms_days=$12, is_active=$13, updated_at=$14, category=$15, contact_type=$16, tags=$17, notes=$18, owner_id=$19, phone_e164=$20 WHERE id=$1`,
        [
          id,
          next.name,
          next.contact_person,
          next.email,
          next.phone,
          phoneDigits(next.phone),
          next.address,
          next.tax_id,
          next.is_customer,
          next.is_supplier,
          next.credit_limit,
          next.payment_terms_days,
          next.is_active,
          this.clock.now().toISOString(),
          next.category,
          next.contact_type,
          next.tags,
          next.notes,
          next.owner_id,
          normalizePhoneE164(next.phone),
        ],
      );
      const changes: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(next))
        if (String(v ?? '') !== String(cur[k] ?? ''))
          changes[k] = { from: cur[k] ?? null, to: v ?? null };
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'contact_updated',
        entityType: 'contact',
        entityId: id,
        summary: `Contact ${next.name} updated`,
        changes,
      });
      return this.getIn(tx, id);
    });
  }

  /** The categories already in use for customers or suppliers, to suggest when typing a new one. */
  async categories(tenantId: string, kind: 'customer' | 'supplier') {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT min(category) AS category FROM contacts
          WHERE category IS NOT NULL AND (($1 = 'customer' AND is_customer) OR ($1 = 'supplier' AND is_supplier))
          GROUP BY lower(category) ORDER BY lower(category)`,
        [kind],
      );
      return { categories: r.rows.map((x) => x.category as string) };
    });
  }

  async list(
    tenantId: string,
    q: {
      search?: string;
      kind?: 'customer' | 'supplier';
      category?: string;
      active?: boolean;
      tag?: string;
      ownerId?: string;
      contactType?: 'person' | 'company';
      limit?: number;
      offset?: number;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const s = q.search?.trim();
      const r = await tx.query(
        `SELECT * FROM contacts
          WHERE ($1::text IS NULL OR name ILIKE '%' || $1 || '%' OR email ILIKE '%' || $1 || '%' OR phone_digits LIKE '%' || $2 || '%')
            AND ($3::text IS NULL OR ($3 = 'customer' AND is_customer) OR ($3 = 'supplier' AND is_supplier))
            AND ($4::boolean IS NULL OR is_active = $4)
            AND ($7::text IS NULL OR lower(category) = lower($7))
            AND ($8::text IS NULL OR $8 = ANY(tags))
            AND ($9::uuid IS NULL OR owner_id = $9)
            AND ($10::text IS NULL OR contact_type = $10)
          ORDER BY lower(name), id LIMIT $5 OFFSET $6`,
        [
          s || null,
          phoneDigits(s) ?? '~none~',
          q.kind ?? null,
          q.active ?? null,
          Math.min(q.limit ?? 50, 200),
          q.offset ?? 0,
          q.category?.trim() || null,
          q.tag?.trim() || null,
          q.ownerId ?? null,
          q.contactType ?? null,
        ],
      );
      // What each person owes us (receivable) or holds as unused credit, and the same for what we owe them, in one query for the page.
      const ids = r.rows.map((x) => x.id as string);
      const bal = await tx.query(
        `SELECT jl.contact_id, am.key, SUM(jl.debit - jl.credit) AS net
           FROM journal_lines jl JOIN account_mappings am ON am.account_id = jl.account_id AND am.key IN ('AR_CONTROL','AP_CONTROL')
          WHERE jl.contact_id = ANY($1::uuid[]) GROUP BY jl.contact_id, am.key`,
        [ids],
      );
      const net = new Map<string, bigint>();
      for (const b of bal.rows) net.set(`${b.contact_id}:${b.key}`, BigInt(b.net));
      return {
        contacts: r.rows.map((x) => {
          const ar = net.get(`${x.id}:AR_CONTROL`) ?? 0n; // debit-positive: they owe us
          const ap = -(net.get(`${x.id}:AP_CONTROL`) ?? 0n); // credit-positive: we owe them
          return {
            ...view(x),
            receivable: (ar > 0n ? ar : 0n).toString(),
            unusedCredit: (ar < 0n ? -ar : 0n).toString(),
            payable: (ap > 0n ? ap : 0n).toString(),
            prepaid: (ap < 0n ? -ap : 0n).toString(),
          };
        }),
      };
    });
  }

  private async getIn(tx: Tx, id: string) {
    const c = (await tx.query(`SELECT * FROM contacts WHERE id=$1`, [id])).rows[0];
    if (!c) throw fail('CONTACT_NOT_FOUND', 404, 'Contact not found');
    return {
      ...view(c),
      balance: (await receivableBalance(tx, id)).toString(),
      payable: (await payableBalance(tx, id)).toString(),
    };
  }
  get(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, (tx) => this.getIn(tx, id));
  }

  // ------------------------------------------------------------ locations

  /** A contact's sites (branches, warehouses, offices), so one customer or supplier with many locations stays one contact. */
  async locations(tenantId: string, contactId: string, includeInactive = false) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT id, label, address, phone, contact_person, is_active FROM contact_locations
          WHERE contact_id=$1 AND ($2 OR is_active) ORDER BY is_active DESC, lower(label)`,
        [contactId, includeInactive],
      );
      return { locations: r.rows.map(locationView) };
    });
  }

  async addLocation(
    tenantId: string,
    contactId: string,
    i: { label: string; address?: string; phone?: string; contactPerson?: string },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const c = (await tx.query(`SELECT name FROM contacts WHERE id=$1`, [contactId])).rows[0];
      if (!c) throw fail('CONTACT_NOT_FOUND', 404, 'Contact not found');
      const id = randomUUID();
      try {
        await tx.query(
          `INSERT INTO contact_locations (id, tenant_id, contact_id, label, address, phone, contact_person)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [
            id,
            tenantId,
            contactId,
            i.label.trim(),
            i.address || null,
            i.phone || null,
            i.contactPerson || null,
          ],
        );
      } catch (e) {
        if ((e as { constraint?: string }).constraint === 'contact_locations_label_idx')
          throw fail('DUPLICATE_LOCATION', 409, `${c.name} already has a location with that name`);
        throw e;
      }
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'contact_location_added',
        entityType: 'contact',
        entityId: contactId,
        summary: `Location ${i.label.trim()} added to ${c.name}`,
      });
      const row = (await tx.query(`SELECT * FROM contact_locations WHERE id=$1`, [id])).rows[0];
      return locationView(row);
    });
  }

  async updateLocation(
    tenantId: string,
    contactId: string,
    id: string,
    i: {
      label?: string;
      address?: string;
      phone?: string;
      contactPerson?: string;
      isActive?: boolean;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const cur = (
        await tx.query(`SELECT * FROM contact_locations WHERE id=$1 AND contact_id=$2 FOR UPDATE`, [
          id,
          contactId,
        ])
      ).rows[0];
      if (!cur) throw fail('LOCATION_NOT_FOUND', 404, 'Location not found');
      try {
        await tx.query(
          `UPDATE contact_locations SET label=$2, address=$3, phone=$4, contact_person=$5, is_active=$6, updated_at=now() WHERE id=$1`,
          [
            id,
            i.label?.trim() ?? cur.label,
            i.address !== undefined ? i.address || null : cur.address,
            i.phone !== undefined ? i.phone || null : cur.phone,
            i.contactPerson !== undefined ? i.contactPerson || null : cur.contact_person,
            i.isActive ?? cur.is_active,
          ],
        );
      } catch (e) {
        if ((e as { constraint?: string }).constraint === 'contact_locations_label_idx')
          throw fail(
            'DUPLICATE_LOCATION',
            409,
            'This contact already has a location with that name',
          );
        throw e;
      }
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'contact_location_updated',
        entityType: 'contact',
        entityId: contactId,
        summary: `Location ${cur.label} changed`,
      });
      return locationView(
        (await tx.query(`SELECT * FROM contact_locations WHERE id=$1`, [id])).rows[0],
      );
    });
  }

  /** Every receivable movement for a contact, with a running balance, straight from the ledger (ACC-022). */
  async statement(tenantId: string, id: string, from?: string, to?: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const c = (await tx.query(`SELECT id, name FROM contacts WHERE id=$1`, [id])).rows[0];
      if (!c) throw fail('CONTACT_NOT_FOUND', 404, 'Contact not found');
      const opening = from
        ? await receivableBalance(
            tx,
            id,
            new Date(Date.parse(from) - 86_400_000).toISOString().slice(0, 10),
          )
        : 0n;
      const r = await tx.query(
        `SELECT je.entry_date::text AS date, je.entry_no, je.source_type, je.source_id, je.memo, je.reversal_of_id IS NOT NULL AS is_reversal, jl.debit, jl.credit,
                COALESCE(si.number, rc.number, cn.number) AS document
           FROM journal_lines jl
           JOIN account_mappings am ON am.account_id = jl.account_id AND am.key = 'AR_CONTROL'
           JOIN journal_entries je ON je.id = jl.entry_id
           LEFT JOIN sales_invoices si ON je.source_type = 'sales_invoice' AND si.id = je.source_id
           LEFT JOIN receipts rc ON je.source_type = 'receipt' AND rc.id = je.source_id
           LEFT JOIN credit_notes cn ON je.source_type = 'credit_note' AND cn.id = je.source_id
          WHERE jl.contact_id = $1 AND ($2::date IS NULL OR je.entry_date >= $2::date) AND ($3::date IS NULL OR je.entry_date <= $3::date)
          ORDER BY je.entry_date, je.entry_no, jl.line_no`,
        [id, from ?? null, to ?? null],
      );
      let bal = opening;
      const rows = r.rows.map((x) => {
        bal += BigInt(x.debit) - BigInt(x.credit);
        return {
          date: x.date,
          entryNo: Number(x.entry_no),
          type: x.source_type,
          document: x.document,
          sourceId: (x.source_id as string | null) ?? null,
          memo: x.memo,
          reversal: x.is_reversal,
          debit: String(x.debit),
          credit: String(x.credit),
          balance: bal.toString(),
        };
      });
      return {
        contact: { id: c.id, name: c.name },
        from: from ?? null,
        to: to ?? null,
        openingBalance: opening.toString(),
        closingBalance: bal.toString(),
        rows,
      };
    });
  }

  /**
   * What we owe one supplier, movement by movement, from the payable control account: bills raise it, payments and supplier
   * credit notes bring it down. The mirror of the customer statement.
   */
  async supplierStatement(tenantId: string, id: string, from?: string, to?: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const c = (await tx.query(`SELECT id, name FROM contacts WHERE id=$1`, [id])).rows[0];
      if (!c) throw fail('CONTACT_NOT_FOUND', 404, 'Contact not found');
      const opening = from
        ? await payableBalance(
            tx,
            id,
            new Date(Date.parse(from) - 86_400_000).toISOString().slice(0, 10),
          )
        : 0n;
      const r = await tx.query(
        `SELECT je.entry_date::text AS date, je.entry_no, je.source_type, je.source_id, je.memo,
                je.reversal_of_id IS NOT NULL AS is_reversal, jl.debit, jl.credit,
                COALESCE(b.number, b.supplier_ref, sp.number, scn.number) AS document
           FROM journal_lines jl
           JOIN account_mappings am ON am.account_id = jl.account_id AND am.key = 'AP_CONTROL'
           JOIN journal_entries je ON je.id = jl.entry_id
           LEFT JOIN bills b ON je.source_type = 'bill' AND b.id = je.source_id
           LEFT JOIN supplier_payments sp ON je.source_type IN ('supplier_payment','payment') AND sp.id = je.source_id
           LEFT JOIN supplier_credit_notes scn ON je.source_type = 'supplier_credit_note' AND scn.id = je.source_id
          WHERE jl.contact_id = $1 AND ($2::date IS NULL OR je.entry_date >= $2::date) AND ($3::date IS NULL OR je.entry_date <= $3::date)
          ORDER BY je.entry_date, je.entry_no, jl.line_no`,
        [id, from ?? null, to ?? null],
      );
      let bal = opening;
      const rows = r.rows.map((x) => {
        // what we owe goes up with a credit (a bill) and down with a debit (a payment)
        bal += BigInt(x.credit) - BigInt(x.debit);
        return {
          date: x.date,
          entryNo: Number(x.entry_no),
          type: x.source_type,
          document: x.document,
          sourceId: (x.source_id as string | null) ?? null,
          memo: x.memo,
          reversal: x.is_reversal,
          debit: String(x.credit),
          credit: String(x.debit),
          balance: bal.toString(),
        };
      });
      return {
        contact: { id: c.id, name: c.name },
        from: from ?? null,
        to: to ?? null,
        openingBalance: opening.toString(),
        closingBalance: bal.toString(),
        rows,
      };
    });
  }
}
