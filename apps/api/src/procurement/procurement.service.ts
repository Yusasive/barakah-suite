import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { DbService } from '../db/db.service.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

function seqNo(prefix: string): string {
  return `${prefix}-${new Date().getUTCFullYear()}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

interface PoLine {
  description: string;
  itemId?: string;
  orderedQty: number;
  receivedQty: number;
  unitPriceKobo: string;
}

interface BidSubmission {
  id: string;
  contactId: string;
  supplierName: string;
  amountKobo: string | null;
  proposal: string;
  submittedAt: string;
}

@Injectable()
export class ProcurementService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async summary(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const [{ rows: counts }, { rows: suppliers }, { rows: warehouses }, { rows: requisitions }] =
        await Promise.all([
          tx.query(`
          SELECT
            (SELECT COUNT(*)::int FROM procurement_rfqs) AS rfqs,
            (SELECT COUNT(*)::int FROM procurement_purchase_orders) AS purchase_orders,
            (SELECT COUNT(*)::int FROM procurement_goods_receipts) AS goods_receipts,
            (SELECT COUNT(*)::int FROM procurement_contracts) AS contracts,
            (SELECT COUNT(*)::int FROM procurement_evaluations) AS evaluations,
            (SELECT COUNT(*)::int FROM procurement_biddings) AS biddings
        `),
          tx.query(
            `SELECT id, name, email, phone FROM contacts WHERE is_supplier = true AND is_active = true ORDER BY name ASC`,
          ),
          tx.query(`SELECT id, name FROM warehouses WHERE is_active = true ORDER BY name ASC`),
          tx.query(
            `SELECT r.id, r.number, r.title, w.state AS status, r.amount::text AS estimated_total,
                    r.needed_by::text AS required_date
               FROM requisitions r JOIN workflow_instances w ON w.id = r.workflow_id
              ORDER BY r.created_at DESC LIMIT 20`,
          ),
        ]);

      return {
        counts: counts[0] ?? {
          rfqs: 0,
          purchase_orders: 0,
          goods_receipts: 0,
          contracts: 0,
          evaluations: 0,
          biddings: 0,
        },
        suppliers,
        warehouses,
        requisitions,
      };
    });
  }

  // ---- RFQs & Quotes ------------------------------------------------------

  async listRfqs(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const [{ rows: rfqs }, { rows: quotes }] = await Promise.all([
        tx.query(
          `SELECT id, rfq_no, requisition_id, title, response_deadline::text, items, invited_vendors,
                  terms, status, created_at::text
             FROM procurement_rfqs
            ORDER BY created_at DESC`,
        ),
        tx.query(
          `SELECT q.id, q.rfq_id, q.contact_id, c.name AS supplier_name, q.quoted_amount_kobo::text,
                  q.valid_until::text, q.notes, q.line_quotes, q.status, q.created_at::text
             FROM procurement_rfq_quotes q
             JOIN contacts c ON c.tenant_id = q.tenant_id AND c.id = q.contact_id
            ORDER BY q.quoted_amount_kobo ASC, q.created_at ASC`,
        ),
      ]);
      const quotesByRfq = new Map<string, unknown[]>();
      for (const q of quotes) {
        const list = quotesByRfq.get(q.rfq_id as string) ?? [];
        list.push(q);
        quotesByRfq.set(q.rfq_id as string, list);
      }
      return {
        rfqs: rfqs.map((r) => ({ ...r, quotes: quotesByRfq.get(r.id as string) ?? [] })),
      };
    });
  }

  async createRfq(
    tenantId: string,
    userId: string,
    input: {
      requisitionId?: string;
      title: string;
      responseDeadline: string;
      items: Array<{ description: string; quantity: number; unit?: string }>;
      invitedVendors?: Array<{ contactId?: string; name: string; email?: string }>;
      terms?: string;
      status?: 'draft' | 'invited';
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const id = randomUUID();
      const rfqNo = seqNo('RFQ');
      const { rows } = await tx.query(
        `INSERT INTO procurement_rfqs
           (id, tenant_id, rfq_no, requisition_id, title, response_deadline, items, invited_vendors, terms, status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11)
         RETURNING id, rfq_no, requisition_id, title, response_deadline::text, items, invited_vendors, terms, status, created_at::text`,
        [
          id,
          tenantId,
          rfqNo,
          input.requisitionId ?? null,
          input.title,
          input.responseDeadline,
          JSON.stringify(input.items),
          JSON.stringify(input.invitedVendors ?? []),
          input.terms ?? null,
          input.status ?? 'invited',
          userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'procurement',
        action: 'rfq.created',
        entityType: 'procurement_rfq',
        entityId: id,
        summary: `Created RFQ ${rfqNo}: ${input.title}`,
      });
      return rows[0];
    });
  }

  async updateRfq(
    tenantId: string,
    id: string,
    input: { status: 'draft' | 'invited' | 'responded' | 'evaluated' | 'closed' | 'cancelled' },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `UPDATE procurement_rfqs SET status = $2, updated_at = now()
          WHERE id = $1
          RETURNING id, rfq_no, title, status`,
        [id, input.status],
      );
      if (!rows.length) throw fail('RFQ_NOT_FOUND', 404, 'RFQ not found');
      await this.audit.record(tx, {
        module: 'procurement',
        action: 'rfq.updated',
        entityType: 'procurement_rfq',
        entityId: id,
        summary: `Updated RFQ ${rows[0].rfq_no} status to ${input.status}`,
      });
      return rows[0];
    });
  }

  async addRfqQuote(
    tenantId: string,
    rfqId: string,
    input: {
      contactId: string;
      quotedAmountKobo: string;
      validUntil: string;
      notes?: string;
      lineQuotes?: Array<{ description: string; unitPriceKobo: string }>;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const [{ rows: rfq }, { rows: sup }] = await Promise.all([
        tx.query(`SELECT id, rfq_no, status FROM procurement_rfqs WHERE id = $1`, [rfqId]),
        tx.query(`SELECT id, name, is_supplier FROM contacts WHERE id = $1`, [input.contactId]),
      ]);
      if (!rfq.length) throw fail('RFQ_NOT_FOUND', 404, 'RFQ not found');
      if (!sup.length || !sup[0].is_supplier)
        throw fail('SUPPLIER_NOT_FOUND', 404, 'Supplier contact not found');

      const id = randomUUID();
      const { rows } = await tx.query(
        `INSERT INTO procurement_rfq_quotes
           (id, tenant_id, rfq_id, contact_id, quoted_amount_kobo, valid_until, notes, line_quotes)
         VALUES ($1, $2, $3, $4, $5::bigint, $6, $7, $8::jsonb)
         RETURNING id, rfq_id, contact_id, quoted_amount_kobo::text, valid_until::text, status, created_at::text`,
        [
          id,
          tenantId,
          rfqId,
          input.contactId,
          input.quotedAmountKobo,
          input.validUntil,
          input.notes ?? null,
          JSON.stringify(input.lineQuotes ?? []),
        ],
      );
      if (rfq[0].status === 'invited' || rfq[0].status === 'draft') {
        await tx.query(
          `UPDATE procurement_rfqs SET status = 'responded', updated_at = now() WHERE id = $1`,
          [rfqId],
        );
      }
      await this.audit.record(tx, {
        module: 'procurement',
        action: 'rfq.quote_recorded',
        entityType: 'procurement_rfq_quote',
        entityId: id,
        summary: `Recorded quote from ${sup[0].name} for ${rfq[0].rfq_no}`,
      });
      return { ...rows[0], supplier_name: sup[0].name };
    });
  }

  // ---- Purchase Orders ----------------------------------------------------

  async listPurchaseOrders(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT po.id, po.po_no, po.rfq_id, po.requisition_id, po.contact_id, c.name AS supplier_name,
                po.order_date::text, po.expected_date::text, po.delivery_address, po.items,
                po.total_kobo::text, po.terms, po.status, po.created_at::text
           FROM procurement_purchase_orders po
           JOIN contacts c ON c.tenant_id = po.tenant_id AND c.id = po.contact_id
          ORDER BY po.created_at DESC`,
      );
      return { purchaseOrders: rows };
    });
  }

  async createPurchaseOrder(
    tenantId: string,
    userId: string,
    input: {
      rfqId?: string;
      requisitionId?: string;
      contactId: string;
      orderDate: string;
      expectedDate: string;
      deliveryAddress?: string;
      terms?: string;
      status?: 'draft' | 'pending_approval' | 'approved' | 'sent';
      items: Array<{
        description: string;
        itemId?: string;
        orderedQty: number;
        unitPriceKobo: string;
      }>;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows: sup } = await tx.query(
        `SELECT id, name, is_supplier FROM contacts WHERE id = $1`,
        [input.contactId],
      );
      if (!sup.length || !sup[0].is_supplier)
        throw fail('SUPPLIER_NOT_FOUND', 404, 'Supplier contact not found');

      if (input.rfqId) {
        const { rows: rfq } = await tx.query(`SELECT id FROM procurement_rfqs WHERE id = $1`, [
          input.rfqId,
        ]);
        if (!rfq.length) throw fail('RFQ_NOT_FOUND', 404, 'RFQ not found');
      }

      const normalized: PoLine[] = input.items.map((l) => ({
        description: l.description,
        itemId: l.itemId,
        orderedQty: l.orderedQty,
        receivedQty: 0,
        unitPriceKobo: l.unitPriceKobo,
      }));
      const totalKobo = normalized.reduce(
        (sum, l) => sum + BigInt(l.orderedQty) * BigInt(l.unitPriceKobo),
        0n,
      );

      const id = randomUUID();
      const poNo = seqNo('PO');
      const status = input.status ?? 'approved';
      const { rows } = await tx.query(
        `INSERT INTO procurement_purchase_orders
           (id, tenant_id, po_no, rfq_id, requisition_id, contact_id, order_date, expected_date,
            delivery_address, items, total_kobo, terms, status, created_by, approved_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::bigint, $12, $13, $14, $15)
         RETURNING id, po_no, rfq_id, contact_id, order_date::text, expected_date::text, items,
                   total_kobo::text, status, created_at::text`,
        [
          id,
          tenantId,
          poNo,
          input.rfqId ?? null,
          input.requisitionId ?? null,
          input.contactId,
          input.orderDate,
          input.expectedDate,
          input.deliveryAddress ?? null,
          JSON.stringify(normalized),
          totalKobo.toString(),
          input.terms ?? null,
          status,
          userId,
          status === 'approved' || status === 'sent' ? userId : null,
        ],
      );
      await this.audit.record(tx, {
        module: 'procurement',
        action: 'po.created',
        category: 'financial',
        entityType: 'procurement_po',
        entityId: id,
        summary: `Issued Purchase Order ${poNo} to ${sup[0].name} (₦${(Number(totalKobo) / 100).toLocaleString()})`,
      });
      return { ...rows[0], supplier_name: sup[0].name };
    });
  }

  async updatePurchaseOrder(
    tenantId: string,
    userId: string,
    id: string,
    input: {
      status:
        | 'draft'
        | 'pending_approval'
        | 'approved'
        | 'sent'
        | 'partially_received'
        | 'completed'
        | 'cancelled';
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `UPDATE procurement_purchase_orders
            SET status = $2,
                approved_by = CASE WHEN $2 IN ('approved', 'sent') AND approved_by IS NULL THEN $3::uuid ELSE approved_by END,
                updated_at = now()
          WHERE id = $1
          RETURNING id, po_no, status`,
        [id, input.status, userId],
      );
      if (!rows.length) throw fail('PO_NOT_FOUND', 404, 'Purchase order not found');
      await this.audit.record(tx, {
        module: 'procurement',
        action: 'po.status_updated',
        category: 'financial',
        entityType: 'procurement_po',
        entityId: id,
        summary: `Updated PO ${rows[0].po_no} status to ${input.status}`,
      });
      return rows[0];
    });
  }

  // ---- Goods Receipts (with Over-Receipt Guard) ---------------------------

  async listGoodsReceipts(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT g.id, g.grn_no, g.po_id, po.po_no, g.warehouse_id, w.name AS warehouse_name,
                g.received_date::text, g.items, g.notes, g.created_at::text
           FROM procurement_goods_receipts g
           JOIN procurement_purchase_orders po ON po.id = g.po_id
           LEFT JOIN warehouses w ON w.id = g.warehouse_id
          ORDER BY g.created_at DESC`,
      );
      return { goodsReceipts: rows };
    });
  }

  async createGoodsReceipt(
    tenantId: string,
    userId: string,
    input: {
      poId: string;
      warehouseId: string;
      receivedDate: string;
      notes?: string;
      items: Array<{
        lineIdx: number;
        receivedQty: number;
        acceptedQty: number;
        rejectedQty: number;
        condition?: string;
      }>;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const [{ rows: pos }, { rows: whs }] = await Promise.all([
        tx.query(
          `SELECT id, po_no, status, items FROM procurement_purchase_orders WHERE id = $1 FOR UPDATE`,
          [input.poId],
        ),
        tx.query(`SELECT id, name FROM warehouses WHERE id = $1`, [input.warehouseId]),
      ]);
      if (!pos.length) throw fail('PO_NOT_FOUND', 404, 'Purchase order not found');
      if (!whs.length) throw fail('WAREHOUSE_NOT_FOUND', 404, 'Warehouse not found');

      const po = pos[0];
      if (po.status === 'cancelled' || po.status === 'draft') {
        throw fail('PO_NOT_RECEIVABLE', 409, `PO in ${po.status} status cannot receive goods`);
      }

      const poLines = (po.items as PoLine[]).map((l) => ({ ...l }));
      const receiptLines: Array<{
        lineIdx: number;
        description: string;
        receivedQty: number;
        acceptedQty: number;
        rejectedQty: number;
        condition: string;
      }> = [];

      for (const item of input.items) {
        if (item.acceptedQty + item.rejectedQty !== item.receivedQty) {
          throw fail(
            'INVALID_QTY_SPLIT',
            400,
            `Line ${item.lineIdx + 1}: acceptedQty + rejectedQty must equal receivedQty`,
          );
        }
        const line = poLines[item.lineIdx];
        if (!line) {
          throw fail('INVALID_PO_LINE', 400, `PO line index ${item.lineIdx} does not exist`);
        }
        const nextReceived = line.receivedQty + item.receivedQty;
        if (nextReceived > line.orderedQty) {
          throw fail(
            'OVER_RECEIPT',
            409,
            `Over-receipt blocked on "${line.description}": ordered ${line.orderedQty}, already received ${line.receivedQty}, attempted ${item.receivedQty}`,
          );
        }
        line.receivedQty = nextReceived;
        receiptLines.push({
          lineIdx: item.lineIdx,
          description: line.description,
          receivedQty: item.receivedQty,
          acceptedQty: item.acceptedQty,
          rejectedQty: item.rejectedQty,
          condition: item.condition ?? 'good',
        });
      }

      const allComplete = poLines.every((l) => l.receivedQty >= l.orderedQty);
      const nextPoStatus = allComplete ? 'completed' : 'partially_received';

      const id = randomUUID();
      const grnNo = seqNo('GRN');
      const { rows } = await tx.query(
        `INSERT INTO procurement_goods_receipts
           (id, tenant_id, grn_no, po_id, warehouse_id, received_date, items, notes, received_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)
         RETURNING id, grn_no, po_id, warehouse_id, received_date::text, items, created_at::text`,
        [
          id,
          tenantId,
          grnNo,
          input.poId,
          input.warehouseId,
          input.receivedDate,
          JSON.stringify(receiptLines),
          input.notes ?? null,
          userId,
        ],
      );

      await tx.query(
        `UPDATE procurement_purchase_orders SET items = $2::jsonb, status = $3, updated_at = now() WHERE id = $1`,
        [input.poId, JSON.stringify(poLines), nextPoStatus],
      );

      await this.audit.record(tx, {
        module: 'procurement',
        action: 'grn.created',
        entityType: 'procurement_grn',
        entityId: id,
        summary: `Recorded Goods Receipt ${grnNo} against PO ${po.po_no} (${nextPoStatus})`,
      });

      return { ...rows[0], po_no: po.po_no, po_status: nextPoStatus, warehouse_name: whs[0].name };
    });
  }

  // ---- Contracts ----------------------------------------------------------

  async listContracts(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT pc.id, pc.contract_no, pc.contact_id, c.name AS supplier_name, pc.title, pc.scope,
                pc.value_kobo::text, pc.start_date::text, pc.end_date::text, pc.renewal_terms,
                pc.owner_name, pc.status, pc.created_at::text
           FROM procurement_contracts pc
           JOIN contacts c ON c.tenant_id = pc.tenant_id AND c.id = pc.contact_id
          ORDER BY pc.created_at DESC`,
      );
      return { contracts: rows };
    });
  }

  async createContract(
    tenantId: string,
    userId: string,
    input: {
      contactId: string;
      title: string;
      scope: string;
      valueKobo: string;
      startDate: string;
      endDate: string;
      renewalTerms?: string;
      ownerName: string;
      status?: 'draft' | 'review' | 'active';
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows: sup } = await tx.query(`SELECT id, name FROM contacts WHERE id = $1`, [
        input.contactId,
      ]);
      if (!sup.length) throw fail('SUPPLIER_NOT_FOUND', 404, 'Supplier contact not found');

      const id = randomUUID();
      const contractNo = seqNo('PCON');
      const { rows } = await tx.query(
        `INSERT INTO procurement_contracts
           (id, tenant_id, contract_no, contact_id, title, scope, value_kobo, start_date, end_date, renewal_terms, owner_name, status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7::bigint, $8, $9, $10, $11, $12, $13)
         RETURNING id, contract_no, contact_id, title, value_kobo::text, start_date::text, end_date::text, status, created_at::text`,
        [
          id,
          tenantId,
          contractNo,
          input.contactId,
          input.title,
          input.scope,
          input.valueKobo,
          input.startDate,
          input.endDate,
          input.renewalTerms ?? null,
          input.ownerName,
          input.status ?? 'active',
          userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'procurement',
        action: 'contract.created',
        category: 'financial',
        entityType: 'procurement_contract',
        entityId: id,
        summary: `Created procurement contract ${contractNo} with ${sup[0].name}`,
      });
      return { ...rows[0], supplier_name: sup[0].name };
    });
  }

  async updateContract(
    tenantId: string,
    id: string,
    input: { status: 'draft' | 'review' | 'active' | 'expired' | 'terminated' },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `UPDATE procurement_contracts SET status = $2, updated_at = now() WHERE id = $1
         RETURNING id, contract_no, title, status`,
        [id, input.status],
      );
      if (!rows.length) throw fail('CONTRACT_NOT_FOUND', 404, 'Procurement contract not found');
      await this.audit.record(tx, {
        module: 'procurement',
        action: 'contract.updated',
        entityType: 'procurement_contract',
        entityId: id,
        summary: `Updated procurement contract ${rows[0].contract_no} to ${input.status}`,
      });
      return rows[0];
    });
  }

  // ---- Vendor Evaluations -------------------------------------------------

  async listEvaluations(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT e.id, e.rfq_id, e.contact_id, c.name AS supplier_name, e.evaluator_name,
                e.criteria_scores, e.total_score::text, e.recommendation, e.conflict_declared,
                e.conflict_note, e.evaluated_at::text, e.created_at::text
           FROM procurement_evaluations e
           JOIN contacts c ON c.tenant_id = e.tenant_id AND c.id = e.contact_id
          ORDER BY e.evaluated_at DESC, e.created_at DESC`,
      );
      return { evaluations: rows };
    });
  }

  async createEvaluation(
    tenantId: string,
    userId: string,
    input: {
      rfqId?: string;
      contactId: string;
      evaluatorName: string;
      criteriaScores: Array<{ criterion: string; weightPct: number; score: number }>;
      recommendation: string;
      conflictDeclared?: boolean;
      conflictNote?: string;
      evaluatedAt: string;
    },
  ) {
    const totalWeight = input.criteriaScores.reduce((s, c) => s + c.weightPct, 0);
    if (totalWeight <= 0) {
      throw fail('INVALID_WEIGHTS', 400, 'Criteria weights must sum to more than zero');
    }
    const weighted = input.criteriaScores.reduce(
      (s, c) => s + (c.score * c.weightPct) / totalWeight,
      0,
    );
    const totalScore = Math.min(100, Math.max(0, Math.round(weighted * 100) / 100));

    return this.db.forTenant(tenantId, async (tx) => {
      const { rows: sup } = await tx.query(`SELECT id, name FROM contacts WHERE id = $1`, [
        input.contactId,
      ]);
      if (!sup.length) throw fail('SUPPLIER_NOT_FOUND', 404, 'Supplier contact not found');

      const id = randomUUID();
      const { rows } = await tx.query(
        `INSERT INTO procurement_evaluations
           (id, tenant_id, rfq_id, contact_id, evaluator_name, criteria_scores, total_score,
            recommendation, conflict_declared, conflict_note, evaluated_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12)
         RETURNING id, rfq_id, contact_id, evaluator_name, criteria_scores, total_score::text,
                   recommendation, conflict_declared, evaluated_at::text`,
        [
          id,
          tenantId,
          input.rfqId ?? null,
          input.contactId,
          input.evaluatorName,
          JSON.stringify(input.criteriaScores),
          totalScore,
          input.recommendation,
          input.conflictDeclared ?? false,
          input.conflictNote ?? null,
          input.evaluatedAt,
          userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'procurement',
        action: 'evaluation.created',
        entityType: 'procurement_evaluation',
        entityId: id,
        summary: `Evaluated supplier ${sup[0].name} (score ${totalScore}/100)`,
      });
      return { ...rows[0], supplier_name: sup[0].name };
    });
  }

  // ---- Sealed Bidding -----------------------------------------------------

  async listBiddings(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT b.id, b.bid_no, b.title, b.description, b.deadline::text, b.status,
                b.submissions, b.awarded_to_id, c.name AS awarded_supplier_name,
                b.opened_at::text, b.created_at::text
           FROM procurement_biddings b
           LEFT JOIN contacts c ON c.tenant_id = b.tenant_id AND c.id = b.awarded_to_id
          ORDER BY b.created_at DESC`,
      );
      const masked = rows.map((row) => {
        const isSealed = row.status === 'draft' || row.status === 'open';
        const rawSubs = (row.submissions as BidSubmission[]) ?? [];
        return {
          ...row,
          submissions: rawSubs.map((s) =>
            isSealed
              ? {
                  id: s.id,
                  contactId: s.contactId,
                  supplierName: s.supplierName,
                  amountKobo: null,
                  proposal: 'Sealed until bid opening',
                  submittedAt: s.submittedAt,
                  sealed: true,
                }
              : { ...s, sealed: false },
          ),
        };
      });
      return { biddings: masked };
    });
  }

  async createBidding(
    tenantId: string,
    userId: string,
    input: { title: string; description: string; deadline: string; status?: 'draft' | 'open' },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const id = randomUUID();
      const bidNo = seqNo('BID');
      const { rows } = await tx.query(
        `INSERT INTO procurement_biddings
           (id, tenant_id, bid_no, title, description, deadline, status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, bid_no, title, description, deadline::text, status, submissions, created_at::text`,
        [
          id,
          tenantId,
          bidNo,
          input.title,
          input.description,
          input.deadline,
          input.status ?? 'open',
          userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'procurement',
        action: 'bidding.created',
        entityType: 'procurement_bidding',
        entityId: id,
        summary: `Created sealed bidding ${bidNo}: ${input.title}`,
      });
      return rows[0];
    });
  }

  async addBidSubmission(
    tenantId: string,
    biddingId: string,
    input: { contactId: string; amountKobo: string; proposal: string },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const [{ rows: bids }, { rows: sup }] = await Promise.all([
        tx.query(
          `SELECT id, bid_no, status, submissions FROM procurement_biddings WHERE id = $1 FOR UPDATE`,
          [biddingId],
        ),
        tx.query(`SELECT id, name FROM contacts WHERE id = $1`, [input.contactId]),
      ]);
      if (!bids.length) throw fail('BIDDING_NOT_FOUND', 404, 'Bidding event not found');
      if (!sup.length) throw fail('SUPPLIER_NOT_FOUND', 404, 'Supplier contact not found');

      const bid = bids[0];
      if (bid.status !== 'open' && bid.status !== 'draft') {
        throw fail('BIDDING_CLOSED', 409, 'Submissions are closed once bids are opened');
      }

      const existing = (bid.submissions as BidSubmission[]) ?? [];
      const submission: BidSubmission = {
        id: randomUUID(),
        contactId: input.contactId,
        supplierName: sup[0].name as string,
        amountKobo: input.amountKobo,
        proposal: input.proposal,
        submittedAt: new Date().toISOString(),
      };
      const updated = [...existing, submission];
      await tx.query(
        `UPDATE procurement_biddings SET submissions = $2::jsonb, updated_at = now() WHERE id = $1`,
        [biddingId, JSON.stringify(updated)],
      );
      await this.audit.record(tx, {
        module: 'procurement',
        action: 'bidding.submission_sealed',
        entityType: 'procurement_bidding',
        entityId: biddingId,
        summary: `Recorded sealed submission from ${sup[0].name} for ${bid.bid_no}`,
      });
      return {
        id: submission.id,
        contactId: submission.contactId,
        supplierName: submission.supplierName,
        amountKobo: null,
        proposal: 'Sealed until bid opening',
        submittedAt: submission.submittedAt,
        sealed: true,
      };
    });
  }

  async openBidding(tenantId: string, userId: string, biddingId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, bid_no, status, submissions FROM procurement_biddings WHERE id = $1 FOR UPDATE`,
        [biddingId],
      );
      if (!rows.length) throw fail('BIDDING_NOT_FOUND', 404, 'Bidding event not found');
      const bid = rows[0];
      if (bid.status !== 'open' && bid.status !== 'draft') {
        throw fail('ALREADY_OPENED', 409, 'Bidding has already been opened');
      }
      const { rows: updated } = await tx.query(
        `UPDATE procurement_biddings
            SET status = 'opened',
                opened_at = now(),
                opened_by = $2,
                updated_at = now()
          WHERE id = $1
          RETURNING id, bid_no, status, submissions, opened_at::text`,
        [biddingId, userId],
      );
      await this.audit.record(tx, {
        module: 'procurement',
        action: 'bidding.opened',
        category: 'financial',
        entityType: 'procurement_bidding',
        entityId: biddingId,
        summary: `Opened sealed bids for ${bid.bid_no}`,
      });
      return updated[0];
    });
  }

  async awardBidding(tenantId: string, biddingId: string, contactId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const [{ rows: bids }, { rows: sup }] = await Promise.all([
        tx.query(`SELECT id, bid_no, status FROM procurement_biddings WHERE id = $1 FOR UPDATE`, [
          biddingId,
        ]),
        tx.query(`SELECT id, name FROM contacts WHERE id = $1`, [contactId]),
      ]);
      if (!bids.length) throw fail('BIDDING_NOT_FOUND', 404, 'Bidding event not found');
      if (!sup.length) throw fail('SUPPLIER_NOT_FOUND', 404, 'Supplier contact not found');
      const bid = bids[0];
      if (bid.status !== 'opened' && bid.status !== 'evaluated') {
        throw fail('BID_NOT_OPENED', 409, 'Bidding must be opened before awarding');
      }
      const { rows: updated } = await tx.query(
        `UPDATE procurement_biddings
            SET status = 'awarded',
                awarded_to_id = $2,
                updated_at = now()
          WHERE id = $1
          RETURNING id, bid_no, status, awarded_to_id`,
        [biddingId, contactId],
      );
      await this.audit.record(tx, {
        module: 'procurement',
        action: 'bidding.awarded',
        category: 'financial',
        entityType: 'procurement_bidding',
        entityId: biddingId,
        summary: `Awarded bidding ${bid.bid_no} to ${sup[0].name}`,
      });
      return { ...updated[0], awarded_supplier_name: sup[0].name };
    });
  }
}
