import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { DbService, type Tx } from '../db/db.service.js';

export type PaymentKind = 'cash' | 'bank_transfer' | 'cheque' | 'card' | 'pos' | 'mobile_money';
export interface PaymentMethod {
  id: string;
  name: string;
  kind: PaymentKind;
  description: string | null;
  isActive: boolean;
  isDefault: boolean;
  timesUsed: number;
}

/** What every business starts with; it can rename, switch off or add to them. */
const STARTERS: Array<{
  name: string;
  kind: PaymentKind;
  description: string;
  isDefault?: boolean;
}> = [
  {
    name: 'Bank transfer',
    kind: 'bank_transfer',
    description: 'A transfer into your bank account',
    isDefault: true,
  },
  { name: 'Cash', kind: 'cash', description: 'Notes and coins' },
  { name: 'POS', kind: 'pos', description: 'A card payment on a POS terminal' },
  { name: 'Card', kind: 'card', description: 'A card payment online' },
  {
    name: 'Mobile money',
    kind: 'mobile_money',
    description: 'A wallet such as OPay, PalmPay or Moniepoint',
  },
  { name: 'Cheque', kind: 'cheque', description: 'A cheque paid into the bank' },
];

const fail = (code: string, status: number, message: string) =>
  new DomainError(code, status, message);

/** A business's own payment methods, each working like one built-in kind (settings gap). */
@Injectable()
export class PaymentMethodsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Gives a business the starter list the first time its methods are needed. */
  private async ensure(tx: Tx, tenantId: string) {
    const n = Number((await tx.query(`SELECT count(*) AS n FROM payment_methods`)).rows[0].n);
    if (n > 0) return;
    let order = 0;
    for (const m of STARTERS)
      await tx.query(
        `INSERT INTO payment_methods (id, tenant_id, name, kind, description, is_default, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING`,
        [randomUUID(), tenantId, m.name, m.kind, m.description, m.isDefault === true, order++],
      );
  }

  list(tenantId: string, includeInactive = false): Promise<{ methods: PaymentMethod[] }> {
    return this.db.forTenant(tenantId, async (tx) => {
      await this.ensure(tx, tenantId);
      const r = await tx.query(
        `SELECT m.*,
                (SELECT count(*) FROM receipts WHERE payment_method_id = m.id)
              + (SELECT count(*) FROM supplier_payments WHERE payment_method_id = m.id)
              + (SELECT count(*) FROM expense_claims WHERE payment_method_id = m.id) AS used
           FROM payment_methods m
          WHERE $1 OR m.is_active
          ORDER BY m.is_default DESC, m.sort_order, lower(m.name)`,
        [includeInactive],
      );
      return { methods: r.rows.map(row) };
    });
  }

  /**
   * The method a payment is recorded with. With an id, it must be one of the business's active methods and its kind
   * replaces the one sent; without one (older clients and the public API) the kind sent is used as it is.
   */
  async resolve(
    tx: Tx,
    id: string | undefined,
    kind: PaymentKind,
  ): Promise<{ kind: PaymentKind; id: string | null; name: string | null }> {
    if (!id) return { kind, id: null, name: null };
    const m = (
      await tx.query(`SELECT id, name, kind FROM payment_methods WHERE id = $1 AND is_active`, [id])
    ).rows[0];
    if (!m)
      throw fail(
        'PAYMENT_METHOD_UNAVAILABLE',
        422,
        'That payment method is not available. Choose another',
      );
    return { kind: m.kind as PaymentKind, id: m.id as string, name: m.name as string };
  }

  create(
    a: { tenantId: string },
    i: { name: string; kind: PaymentKind; description?: string | null; isActive?: boolean },
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      await this.ensure(tx, a.tenantId);
      const id = randomUUID();
      try {
        await tx.query(
          `INSERT INTO payment_methods (id, tenant_id, name, kind, description, is_active, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6, (SELECT COALESCE(max(sort_order), 0) + 1 FROM payment_methods))`,
          [
            id,
            a.tenantId,
            i.name.trim(),
            i.kind,
            i.description?.trim() || null,
            i.isActive ?? true,
          ],
        );
      } catch (e) {
        throw this.duplicate(e, i.name);
      }
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'payment_method_created',
        entityType: 'payment_method',
        entityId: id,
        summary: `Payment method "${i.name.trim()}" added`,
      });
      return this.get(tx, id);
    });
  }

  update(
    a: { tenantId: string },
    id: string,
    i: { name?: string; kind?: PaymentKind; description?: string | null; isActive?: boolean },
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const was = (await tx.query(`SELECT * FROM payment_methods WHERE id = $1 FOR UPDATE`, [id]))
        .rows[0];
      if (!was) throw fail('NOT_FOUND', 404, 'That payment method was not found');
      if (i.isActive === false && was.is_default)
        throw fail(
          'DEFAULT_METHOD',
          409,
          'This is the default method. Make another method the default before switching this one off',
        );
      try {
        await tx.query(
          `UPDATE payment_methods SET name = $2, kind = $3, description = $4, is_active = $5, updated_at = now() WHERE id = $1`,
          [
            id,
            i.name?.trim() ?? was.name,
            i.kind ?? was.kind,
            i.description === undefined ? was.description : i.description?.trim() || null,
            i.isActive ?? was.is_active,
          ],
        );
      } catch (e) {
        throw this.duplicate(e, i.name ?? was.name);
      }
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'payment_method_updated',
        entityType: 'payment_method',
        entityId: id,
        summary: `Payment method "${i.name?.trim() ?? was.name}" changed`,
      });
      return this.get(tx, id);
    });
  }

  setDefault(a: { tenantId: string }, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const m = (await tx.query(`SELECT name, is_active FROM payment_methods WHERE id = $1`, [id]))
        .rows[0];
      if (!m) throw fail('NOT_FOUND', 404, 'That payment method was not found');
      if (!m.is_active)
        throw fail('METHOD_OFF', 409, 'Switch the method on before making it the default');
      await tx.query(
        `UPDATE payment_methods SET is_default = false WHERE is_default AND id <> $1`,
        [id],
      );
      await tx.query(
        `UPDATE payment_methods SET is_default = true, updated_at = now() WHERE id = $1`,
        [id],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'payment_method_default',
        entityType: 'payment_method',
        entityId: id,
        summary: `"${m.name}" is now the default payment method`,
      });
      return this.get(tx, id);
    });
  }

  /** A method never used can be deleted; one that was used is switched off instead, so past payments keep it. */
  remove(a: { tenantId: string }, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const m = await this.get(tx, id);
      if (m.isDefault)
        throw fail(
          'DEFAULT_METHOD',
          409,
          'Make another method the default before deleting this one',
        );
      if (m.timesUsed > 0)
        throw fail(
          'METHOD_IN_USE',
          409,
          `"${m.name}" was used for ${m.timesUsed} payment${m.timesUsed === 1 ? '' : 's'}, so it cannot be deleted. Switch it off instead`,
        );
      await tx.query(`DELETE FROM payment_methods WHERE id = $1`, [id]);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'payment_method_deleted',
        entityType: 'payment_method',
        entityId: id,
        summary: `Payment method "${m.name}" deleted`,
      });
    });
  }

  private async get(tx: Tx, id: string): Promise<PaymentMethod> {
    const r = (
      await tx.query(
        `SELECT m.*,
                (SELECT count(*) FROM receipts WHERE payment_method_id = m.id)
              + (SELECT count(*) FROM supplier_payments WHERE payment_method_id = m.id)
              + (SELECT count(*) FROM expense_claims WHERE payment_method_id = m.id) AS used
           FROM payment_methods m WHERE m.id = $1`,
        [id],
      )
    ).rows[0];
    if (!r) throw fail('NOT_FOUND', 404, 'That payment method was not found');
    return row(r);
  }

  private duplicate(e: unknown, name: string) {
    return (e as { code?: string }).code === '23505'
      ? fail('DUPLICATE_METHOD', 409, `There is already a payment method called "${name.trim()}"`)
      : e;
  }
}

const row = (r: Record<string, unknown>): PaymentMethod => ({
  id: r.id as string,
  name: r.name as string,
  kind: r.kind as PaymentKind,
  description: (r.description as string | null) ?? null,
  isActive: r.is_active as boolean,
  isDefault: r.is_default as boolean,
  timesUsed: Number(r.used ?? 0),
});
