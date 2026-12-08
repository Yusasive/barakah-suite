import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { deliverSchema, waybillSchema } from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../common/clock.js';
import { DbService, type Tx } from '../db/db.service.js';
import { fail, lagosDate, lockContact, nextNumber, resolveBranch } from './shared.js';
import type { Actor } from './sales.service.js';
import { toMilli } from './sales.service.js';
import { committed, deliveryStatus, remaining, type SentLine } from './waybill.logic.js';

type Input = z.infer<typeof waybillSchema>;

@Injectable()
export class WaybillsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  private async sentByLine(
    tx: Tx,
    invoiceId: string,
    exceptWaybill?: string,
  ): Promise<Map<string, SentLine[]>> {
    const r = await tx.query(
      `SELECT wl.invoice_line_id, w.status, wl.quantity_milli, wl.delivered_milli FROM waybill_lines wl JOIN waybills w ON w.id = wl.waybill_id AND w.tenant_id = wl.tenant_id
        WHERE w.invoice_id = $1 AND w.status IN ('dispatched','partially_delivered','delivered') AND ($2::uuid IS NULL OR w.id <> $2)`,
      [invoiceId, exceptWaybill ?? null],
    );
    const m = new Map<string, SentLine[]>();
    for (const x of r.rows)
      m.set(x.invoice_line_id, [
        ...(m.get(x.invoice_line_id) ?? []),
        {
          status: x.status,
          quantity: BigInt(x.quantity_milli),
          delivered: x.delivered_milli === null ? null : BigInt(x.delivered_milli),
        },
      ]);
    return m;
  }

  private async resolveLines(tx: Tx, i: Input, exceptWaybill?: string) {
    if (!i.invoiceId) {
      if (i.lines.some((l) => l.invoiceLineNo !== undefined))
        throw fail('NO_INVOICE', 422, 'Lines refer to invoice lines, but no invoice is named');
      return {
        invoice: null,
        lines: i.lines.map((l, n) => ({
          lineNo: n + 1,
          invoiceLineId: null as string | null,
          description: l.description,
          quantity: toMilli(l.quantity),
        })),
      };
    }
    const inv = (
      await tx.query(`SELECT id, status, contact_id, number FROM sales_invoices WHERE id=$1`, [
        i.invoiceId,
      ])
    ).rows[0];
    if (!inv) throw fail('INVOICE_NOT_FOUND', 404, 'Invoice not found');
    if (inv.status !== 'issued')
      throw fail('INVOICE_NOT_ISSUED', 409, 'Goods can only be sent against an issued invoice');
    if (i.contactId && i.contactId !== inv.contact_id)
      throw fail('CONTACT_MISMATCH', 422, 'That customer is not the one on the invoice');
    const invLines = new Map(
      (
        await tx.query(
          `SELECT id, line_no, quantity_milli FROM sales_invoice_lines WHERE invoice_id=$1`,
          [inv.id],
        )
      ).rows.map((x) => [x.line_no as number, x]),
    );
    const sent = await this.sentByLine(tx, inv.id, exceptWaybill);
    const asked = new Map<number, bigint>();
    const lines = i.lines.map((l, n) => {
      if (l.invoiceLineNo === undefined)
        throw fail(
          'LINE_NEEDS_INVOICE_LINE',
          422,
          `Line ${n + 1}: say which invoice line this sends`,
        );
      const il = invLines.get(l.invoiceLineNo);
      if (!il)
        throw fail(
          'INVOICE_LINE_NOT_FOUND',
          422,
          `Line ${n + 1}: the invoice has no line ${l.invoiceLineNo}`,
        );
      const q = toMilli(l.quantity);
      if (q <= 0n)
        throw fail('INVALID_QUANTITY', 422, `Line ${n + 1}: quantity must be above zero`);
      asked.set(l.invoiceLineNo, (asked.get(l.invoiceLineNo) ?? 0n) + q);
      return {
        lineNo: n + 1,
        invoiceLineId: il.id as string,
        description: l.description,
        quantity: q,
      };
    });
    for (const [no, q] of asked) {
      const il = invLines.get(no)!;
      const left = remaining(BigInt(il.quantity_milli), sent.get(il.id) ?? []);
      if (q > left)
        throw fail(
          'EXCEEDS_INVOICE',
          409,
          `Invoice line ${no}: ${q} thousandths asked for but only ${left} are left to send`,
        );
    }
    return { invoice: inv, lines };
  }

  private async write(
    tx: Tx,
    a: Actor,
    id: string,
    i: Input,
    lines: Array<{
      lineNo: number;
      invoiceLineId: string | null;
      description: string;
      quantity: bigint;
    }>,
  ) {
    for (const l of lines)
      await tx.query(
        `INSERT INTO waybill_lines (id, tenant_id, waybill_id, line_no, invoice_line_id, description, quantity_milli) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          randomUUID(),
          a.tenantId,
          id,
          l.lineNo,
          l.invoiceLineId,
          l.description,
          l.quantity.toString(),
        ],
      );
  }

  private async location(
    tx: Tx,
    contactId: string,
    locationId: string | undefined | null,
    invoiceId: string | null,
  ): Promise<{ id: string; text: string } | null> {
    let id = locationId ?? null;
    if (!id && invoiceId)
      id =
        (await tx.query(`SELECT location_id FROM sales_invoices WHERE id=$1`, [invoiceId])).rows[0]
          ?.location_id ?? null;
    if (!id) return null;
    const l = (
      await tx.query(
        `SELECT id, label, address, phone, contact_person FROM contact_locations WHERE id=$1 AND contact_id=$2 AND is_active`,
        [id, contactId],
      )
    ).rows[0];
    if (!l) throw fail('LOCATION_NOT_FOUND', 422, 'That location does not belong to this customer');
    const text = [
      l.label,
      l.address,
      [l.contact_person, l.phone].filter(Boolean).join(', ') || null,
    ]
      .filter(Boolean)
      .join(' · ');
    return { id: l.id as string, text };
  }

  async create(a: Actor, i: Input) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const { invoice, lines } = await this.resolveLines(tx, i);
      const contactId = invoice?.contact_id ?? i.contactId!;
      await lockContact(tx, contactId, 'customer');
      const branchId = await resolveBranch(tx, i.branchId);
      const loc = await this.location(tx, contactId, i.locationId, invoice?.id ?? null);
      const id = randomUUID();
      await tx.query(
        `INSERT INTO waybills (id, tenant_id, invoice_id, contact_id, branch_id, delivery_address, vehicle, driver, notes, created_by, location_id, driver_phone) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          id,
          a.tenantId,
          invoice?.id ?? null,
          contactId,
          branchId,
          i.deliveryAddress ?? loc?.text ?? null,
          i.vehicle ?? null,
          i.driver ?? null,
          i.notes ?? null,
          a.userId,
          loc?.id ?? null,
          i.driverPhone ?? null,
        ],
      );
      await this.write(tx, a, id, i, lines);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'waybill_drafted',
        entityType: 'waybill',
        entityId: id,
        summary: invoice ? `Draft waybill for ${invoice.number}` : 'Draft stand-alone waybill',
      });
      return this.getIn(tx, id);
    });
  }

  async update(a: Actor, id: string, i: Input) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const w = (await tx.query(`SELECT * FROM waybills WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (!w) throw fail('WAYBILL_NOT_FOUND', 404, 'Waybill not found');
      if (w.status !== 'draft') throw fail('NOT_A_DRAFT', 409, 'Only a draft can be edited');
      if ((i.invoiceId ?? null) !== (w.invoice_id ?? null))
        throw fail(
          'INVOICE_FIXED',
          422,
          'A waybill cannot be moved to another invoice. Create a new one',
        );
      const { invoice, lines } = await this.resolveLines(tx, i, id);
      const branchId = await resolveBranch(tx, i.branchId ?? w.branch_id ?? undefined);
      const loc = await this.location(
        tx,
        w.contact_id,
        i.locationId ?? w.location_id,
        invoice?.id ?? null,
      );
      await tx.query(`DELETE FROM waybill_lines WHERE waybill_id=$1`, [id]);
      await this.write(tx, a, id, i, lines);
      await tx.query(
        `UPDATE waybills SET branch_id=$2, delivery_address=$3, vehicle=$4, driver=$5, notes=$6, version=version+1, updated_at=$7, location_id=$8, driver_phone=$9 WHERE id=$1`,
        [
          id,
          branchId,
          i.deliveryAddress ?? loc?.text ?? null,
          i.vehicle ?? null,
          i.driver ?? null,
          i.notes ?? null,
          this.clock.now().toISOString(),
          loc?.id ?? null,
          i.driverPhone ?? null,
        ],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'waybill_edited',
        entityType: 'waybill',
        entityId: id,
        summary: invoice ? `Draft waybill for ${invoice.number} edited` : 'Draft waybill edited',
      });
      return this.getIn(tx, id);
    });
  }

  async delete(a: Actor, id: string) {
    await this.db.forTenant(a.tenantId, async (tx) => {
      const w = (await tx.query(`SELECT status FROM waybills WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!w) throw fail('WAYBILL_NOT_FOUND', 404, 'Waybill not found');
      if (w.status !== 'draft')
        throw fail('NOT_A_DRAFT', 409, 'A dispatched waybill cannot be deleted. Cancel it instead');
      await tx.query(`DELETE FROM waybills WHERE id=$1`, [id]);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'waybill_draft_deleted',
        entityType: 'waybill',
        entityId: id,
        summary: 'Draft waybill deleted',
      });
    });
  }

  async pack(
    a: Actor,
    id: string,
    input: { vehicle?: string; driver?: string; driverPhone?: string; notes?: string } = {},
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const w = (await tx.query(`SELECT * FROM waybills WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (!w) throw fail('WAYBILL_NOT_FOUND', 404, 'Waybill not found');
      if (w.status !== 'draft')
        throw fail(
          'ALREADY_PACKED',
          409,
          w.status === 'packed'
            ? 'This waybill is already packed'
            : 'Only a draft waybill can be marked as packed',
        );
      const now = this.clock.now().toISOString();
      await tx.query(
        `UPDATE waybills
            SET status='packed',
                packed_at=$2,
                packed_by=$3,
                vehicle=COALESCE($4, vehicle),
                driver=COALESCE($5, driver),
                notes=COALESCE($6, notes),
                driver_phone=COALESCE($7, driver_phone),
                version=version+1,
                updated_at=$2
          WHERE id=$1`,
        [
          id,
          now,
          a.userId,
          input.vehicle ?? null,
          input.driver ?? null,
          input.notes ?? null,
          input.driverPhone ?? null,
        ],
      );
      await this.audit.record(tx, {
        module: 'inventory',
        action: 'waybill_packed',
        entityType: 'waybill',
        entityId: id,
        summary: 'Waybill marked as packed',
      });
      return this.getIn(tx, id);
    });
  }

  async dispatch(
    a: Actor,
    id: string,
    input?:
      | string
      | { dispatchDate?: string; vehicle?: string; driver?: string; driverPhone?: string },
  ) {
    const opts = typeof input === 'string' ? { dispatchDate: input } : (input ?? {});
    return this.db.forTenant(a.tenantId, async (tx) => {
      const pre = (await tx.query(`SELECT invoice_id FROM waybills WHERE id=$1`, [id])).rows[0];
      if (!pre) throw fail('WAYBILL_NOT_FOUND', 404, 'Waybill not found');
      if (pre.invoice_id)
        await tx.query(`SELECT id FROM sales_invoices WHERE id=$1 FOR UPDATE`, [pre.invoice_id]);
      const w = (await tx.query(`SELECT * FROM waybills WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (w.status !== 'draft' && w.status !== 'packed')
        throw fail('ALREADY_DISPATCHED', 409, 'This waybill has already been dispatched');
      const stored = (
        await tx.query(
          `SELECT wl.line_no, wl.description, wl.quantity_milli, wl.invoice_line_id, il.line_no AS invoice_line_no FROM waybill_lines wl LEFT JOIN sales_invoice_lines il ON il.id = wl.invoice_line_id WHERE wl.waybill_id=$1 ORDER BY wl.line_no`,
          [id],
        )
      ).rows;
      await this.resolveLines(
        tx,
        {
          invoiceId: w.invoice_id ?? undefined,
          contactId: w.contact_id ?? undefined,
          lines: stored.map((l) => ({
            invoiceLineNo: l.invoice_line_no ?? undefined,
            description: l.description,
            quantity: `${BigInt(l.quantity_milli) / 1000n}.${String(BigInt(l.quantity_milli) % 1000n).padStart(3, '0')}`,
          })),
        },
        id,
      );
      const number = await nextNumber(tx, a.tenantId, 'waybill', 'WB-');
      await tx.query(
        `UPDATE waybills
            SET status='dispatched',
                number=$2,
                dispatch_date=$3,
                dispatched_by=$4,
                vehicle=COALESCE($5, vehicle),
                driver=COALESCE($6, driver),
                driver_phone=COALESCE($8, driver_phone),
                version=version+1,
                updated_at=$7
          WHERE id=$1`,
        [
          id,
          number,
          opts.dispatchDate ?? lagosDate(this.clock.now()),
          a.userId,
          opts.vehicle ?? null,
          opts.driver ?? null,
          this.clock.now().toISOString(),
          opts.driverPhone ?? null,
        ],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'waybill_dispatched',
        entityType: 'waybill',
        entityId: id,
        summary: `Waybill ${number} dispatched`,
      });
      return this.getIn(tx, id);
    });
  }

  /**
   * Records what arrived. `byScan` is the receiver confirming it themselves from the waybill's QR code, with no
   * one signed in, so the audit entry says so.
   */
  async deliver(
    a: Pick<Actor, 'tenantId'>,
    id: string,
    i: z.infer<typeof deliverSchema>,
    byScan = false,
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const w = (await tx.query(`SELECT * FROM waybills WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (!w) throw fail('WAYBILL_NOT_FOUND', 404, 'Waybill not found');
      if (w.status !== 'dispatched')
        throw fail(
          'NOT_AWAITING_DELIVERY',
          409,
          w.status === 'draft' || w.status === 'packed'
            ? 'Dispatch the waybill first'
            : 'Delivery has already been recorded or the waybill is cancelled',
        );
      if (w.invoice_id)
        await tx.query(`SELECT id FROM sales_invoices WHERE id=$1 FOR UPDATE`, [w.invoice_id]);
      const lines = (
        await tx.query(
          `SELECT id, line_no, quantity_milli FROM waybill_lines WHERE waybill_id=$1 ORDER BY line_no`,
          [id],
        )
      ).rows;
      const given = new Map(i.lines.map((l) => [l.lineNo, toMilli(l.delivered)]));
      if (given.size !== i.lines.length) throw fail('DUPLICATE_LINE', 422, 'A line appears twice');
      for (const no of given.keys())
        if (!lines.some((l) => l.line_no === no))
          throw fail('LINE_NOT_FOUND', 422, `The waybill has no line ${no}`);
      const result = lines.map((l) => {
        const d = given.get(l.line_no);
        if (d === undefined)
          throw fail(
            'LINE_MISSING',
            422,
            `Say how much of line ${l.line_no} was delivered (0 if none)`,
          );
        if (d > BigInt(l.quantity_milli))
          throw fail('MORE_THAN_SENT', 422, `Line ${l.line_no}: more was delivered than was sent`);
        return { id: l.id as string, quantity: BigInt(l.quantity_milli), delivered: d };
      });
      for (const r of result)
        await tx.query(`UPDATE waybill_lines SET delivered_milli=$2 WHERE id=$1`, [
          r.id,
          r.delivered.toString(),
        ]);
      const status = deliveryStatus(result);
      await tx.query(
        `UPDATE waybills SET status=$2, receiver_name=$3, receiver_phone=$4, received_at=$5, version=version+1, updated_at=$6, confirmed_by_scan=$7 WHERE id=$1`,
        [
          id,
          status,
          i.receiverName,
          i.receiverPhone ?? null,
          i.receivedAt ?? this.clock.now().toISOString(),
          this.clock.now().toISOString(),
          byScan,
        ],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'waybill_delivered',
        entityType: 'waybill',
        entityId: id,
        summary: `Waybill ${w.number} ${status === 'delivered' ? 'delivered in full' : 'delivered in part'} to ${i.receiverName}${byScan ? ', confirmed by the receiver from the QR code' : ''}`,
        ...(byScan ? { actorType: 'anonymous' as const, source: 'web' as const } : {}),
        changes: { status: { from: 'dispatched', to: status } },
      });
      return this.getIn(tx, id);
    });
  }

  async cancel(a: Actor, id: string, reason: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const w = (await tx.query(`SELECT * FROM waybills WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (!w) throw fail('WAYBILL_NOT_FOUND', 404, 'Waybill not found');
      if (w.status === 'cancelled')
        throw fail('ALREADY_CANCELLED', 409, 'This waybill is already cancelled');
      if (w.status === 'delivered' || w.status === 'partially_delivered')
        throw fail('ALREADY_DELIVERED', 409, 'Delivery has been recorded. It cannot be cancelled');
      await tx.query(
        `UPDATE waybills SET status='cancelled', cancel_reason=$2, version=version+1, updated_at=$3 WHERE id=$1`,
        [id, reason, this.clock.now().toISOString()],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'waybill_cancelled',
        entityType: 'waybill',
        entityId: id,
        summary: `Waybill ${w.number ?? '(draft)'} cancelled: ${reason}`,
      });
      return this.getIn(tx, id);
    });
  }

  private async getIn(tx: Tx, id: string) {
    const w = (
      await tx.query(
        `SELECT w.*, w.dispatch_date::text AS dispatch_d, c.name AS contact_name, i.number AS invoice_number FROM waybills w JOIN contacts c ON c.id = w.contact_id AND c.tenant_id = w.tenant_id LEFT JOIN sales_invoices i ON i.id = w.invoice_id AND i.tenant_id = w.tenant_id WHERE w.id=$1`,
        [id],
      )
    ).rows[0];
    if (!w) throw fail('WAYBILL_NOT_FOUND', 404, 'Waybill not found');
    const lines = (
      await tx.query(
        `SELECT wl.*, il.line_no AS invoice_line_no FROM waybill_lines wl LEFT JOIN sales_invoice_lines il ON il.id = wl.invoice_line_id WHERE wl.waybill_id=$1 ORDER BY wl.line_no`,
        [id],
      )
    ).rows;
    return {
      id: w.id,
      number: w.number,
      status: w.status,
      invoice: w.invoice_id ? { id: w.invoice_id, number: w.invoice_number } : null,
      contact: { id: w.contact_id, name: w.contact_name },
      branchId: (w.branch_id as string | null) ?? null,
      locationId: (w.location_id as string | null) ?? null,
      dispatchDate: w.dispatch_d,
      deliveryAddress: w.delivery_address,
      vehicle: w.vehicle,
      driver: w.driver,
      driverPhone: (w.driver_phone as string | null) ?? null,
      receiver: w.receiver_name
        ? {
            name: w.receiver_name,
            phone: w.receiver_phone,
            receivedAt: w.received_at,
            byScan: Boolean(w.confirmed_by_scan),
          }
        : null,
      notes: w.notes,
      cancelReason: w.cancel_reason,
      lines: lines.map((l) => ({
        lineNo: l.line_no,
        invoiceLineNo: l.invoice_line_no,
        description: l.description,
        quantityMilli: String(l.quantity_milli),
        deliveredMilli: l.delivered_milli === null ? null : String(l.delivered_milli),
      })),
      version: w.version,
    };
  }
  get(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, (tx) => this.getIn(tx, id));
  }

  async recentDrivers(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const rows = (
        await tx.query(
          `SELECT driver, driver_phone, vehicle
             FROM (
               SELECT DISTINCT ON (lower(driver)) driver, driver_phone, vehicle, updated_at
                 FROM waybills
                WHERE driver IS NOT NULL AND btrim(driver) <> ''
                ORDER BY lower(driver), updated_at DESC
             ) d
            ORDER BY updated_at DESC
            LIMIT 50`,
        )
      ).rows;
      const vehicles = (
        await tx.query(
          `SELECT vehicle FROM (
             SELECT DISTINCT ON (upper(vehicle)) vehicle, updated_at FROM waybills
              WHERE vehicle IS NOT NULL AND btrim(vehicle) <> ''
              ORDER BY upper(vehicle), updated_at DESC
           ) v ORDER BY updated_at DESC LIMIT 50`,
        )
      ).rows;
      return {
        drivers: rows.map((r) => ({
          name: r.driver as string,
          phone: (r.driver_phone as string | null) ?? null,
          vehicle: (r.vehicle as string | null) ?? null,
        })),
        vehicles: vehicles.map((r) => r.vehicle as string),
      };
    });
  }

  async summary(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = (
        await tx.query(
          `SELECT count(*) FILTER (WHERE status <> 'cancelled')::int AS total,
                  count(*) FILTER (WHERE status IN ('draft','packed'))::int AS packed,
                  count(*) FILTER (WHERE status IN ('dispatched','partially_delivered'))::int AS on_the_way,
                  count(*) FILTER (WHERE status = 'delivered')::int AS delivered
             FROM waybills`,
        )
      ).rows[0];
      return {
        totalOrders: r.total as number,
        packed: r.packed as number,
        onTheWay: r.on_the_way as number,
        delivered: r.delivered as number,
        pending: (r.packed + r.on_the_way) as number,
      };
    });
  }

  async list(
    tenantId: string,
    q: { status?: string; invoiceId?: string; contactId?: string; limit?: number; offset?: number },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT w.id, w.number, w.status, w.dispatch_date::text AS d, w.invoice_id, i.number AS invoice_number, w.contact_id, c.name AS contact_name
           FROM waybills w JOIN contacts c ON c.id = w.contact_id AND c.tenant_id = w.tenant_id LEFT JOIN sales_invoices i ON i.id = w.invoice_id AND i.tenant_id = w.tenant_id
          WHERE ($1::text IS NULL OR w.status = $1) AND ($2::uuid IS NULL OR w.invoice_id = $2) AND ($3::uuid IS NULL OR w.contact_id = $3)
          ORDER BY w.created_at DESC, w.id LIMIT $4 OFFSET $5`,
        [
          q.status ?? null,
          q.invoiceId ?? null,
          q.contactId ?? null,
          Math.min(q.limit ?? 50, 200),
          q.offset ?? 0,
        ],
      );
      return {
        waybills: r.rows.map((x) => ({
          id: x.id,
          number: x.number,
          status: x.status,
          dispatchDate: x.d,
          invoice: x.invoice_id ? { id: x.invoice_id, number: x.invoice_number } : null,
          contact: { id: x.contact_id, name: x.contact_name },
        })),
      };
    });
  }

  async deliveryStatus(tenantId: string, invoiceId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const inv = (
        await tx.query(`SELECT id, number, status FROM sales_invoices WHERE id=$1`, [invoiceId])
      ).rows[0];
      if (!inv) throw fail('INVOICE_NOT_FOUND', 404, 'Invoice not found');
      const lines = (
        await tx.query(
          `SELECT id, line_no, description, quantity_milli FROM sales_invoice_lines WHERE invoice_id=$1 ORDER BY line_no`,
          [invoiceId],
        )
      ).rows;
      const sent = await this.sentByLine(tx, invoiceId);
      return {
        invoice: { id: inv.id, number: inv.number },
        lines: lines.map((l) => {
          const s = sent.get(l.id) ?? [];
          const q = BigInt(l.quantity_milli);
          return {
            lineNo: l.line_no,
            description: l.description,
            invoicedMilli: q.toString(),
            committedMilli: committed(s).toString(),
            remainingMilli: remaining(q, s).toString(),
          };
        }),
      };
    });
  }
}
