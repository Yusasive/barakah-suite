import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { DbService } from '../db/db.service.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

function codeNo(prefix: string): string {
  return `${prefix}-${new Date().getUTCFullYear()}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

@Injectable()
export class IslamicExtensionsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // ---- Zakah Foundations & Remittances ------------------------------------

  async listZakahFoundations(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, name, registration_no, email, phone, bank_name, bank_account_no, bank_account_name, status,
                focus, description, location, website, is_featured, (organisation_tenant_id IS NOT NULL) AS on_barakah
           FROM zakah_foundations WHERE status = 'active'
          ORDER BY is_featured DESC, featured_at DESC NULLS LAST, name ASC`,
      );
      return { foundations: rows };
    });
  }

  async listZakahRemittances(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT r.id, r.assessment_id, r.assessment_no, r.foundation_id, f.name AS foundation_name,
                r.amount_kobo::text, r.zakah_due_kobo::text, r.method, r.payment_date::text,
                r.hijri_year, r.evidence_reference, r.status, r.decision_note, r.created_at::text
           FROM zakah_remittances r
           JOIN zakah_foundations f ON f.id = r.foundation_id
          ORDER BY r.created_at DESC`,
      );
      return { remittances: rows };
    });
  }

  async createZakahRemittance(
    tenantId: string,
    userId: string,
    input: {
      assessmentId?: string;
      assessmentNo?: string;
      foundationId: string;
      amountKobo: string;
      zakahDueKobo?: string;
      method: 'bank_transfer' | 'cash' | 'cheque';
      paymentDate: string;
      hijriYear: number;
      evidenceReference?: string;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const fQ = await tx.query<{ id: string; status: string }>(
        `SELECT id, status FROM zakah_foundations WHERE id = $1`,
        [input.foundationId],
      );
      if (!fQ.rows[0] || fQ.rows[0].status !== 'active') {
        throw fail('NOT_FOUND', 404, 'Active Zakah foundation not found.');
      }

      const id = randomUUID();
      const status = input.evidenceReference?.trim() ? 'paid_awaiting_approval' : 'pending';
      const assessmentNo = input.assessmentNo?.trim() || codeNo('ZAK');

      await tx.query(
        `INSERT INTO zakah_remittances (
           id, tenant_id, assessment_id, assessment_no, foundation_id, amount_kobo,
           zakah_due_kobo, method, payment_date, hijri_year, evidence_reference, status, recorded_by
         ) VALUES ($1, $2, $3, $4, $5, $6::bigint, $7::bigint, $8, $9::date, $10, $11, $12, $13)`,
        [
          id,
          tenantId,
          input.assessmentId ?? null,
          assessmentNo,
          input.foundationId,
          input.amountKobo,
          input.zakahDueKobo ?? input.amountKobo,
          input.method,
          input.paymentDate,
          input.hijriYear,
          input.evidenceReference?.trim() || null,
          status,
          userId,
        ],
      );

      await this.audit.record(tx, {
        module: 'islamic',
        action: 'zakah.remittance_recorded',
        category: 'financial',
        entityType: 'zakah_remittance',
        entityId: id,
        changes: { amountKobo: { to: input.amountKobo }, status: { to: status } },
      });

      return { id, status, assessmentNo };
    });
  }

  // ---- Takaful ------------------------------------------------------------

  async listTakaful(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const providers = (
        await tx.query(
          `SELECT id, name, license_no, contact_email, website FROM takaful_providers WHERE status = 'active' ORDER BY name ASC`,
        )
      ).rows;
      const policies = (
        await tx.query(
          `SELECT tp.id, tp.provider_id, p.name AS provider_name, tp.policy_no, tp.programme_name,
                  tp.coverage_type, tp.contribution_kobo::text, tp.coverage_amount_kobo::text,
                  tp.start_date::text, tp.end_date::text, tp.status, tp.notes
             FROM takaful_policies tp
             JOIN takaful_providers p ON p.id = tp.provider_id
            ORDER BY tp.created_at DESC`,
        )
      ).rows;
      return { providers, policies };
    });
  }

  async createTakafulPolicy(
    tenantId: string,
    userId: string,
    input: {
      providerId: string;
      programmeName: string;
      coverageType: 'general' | 'family' | 'motor' | 'marine' | 'fire' | 'cargo' | 'micro';
      contributionKobo: string;
      coverageAmountKobo: string;
      startDate: string;
      endDate: string;
      notes?: string;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const id = randomUUID();
      const policyNo = codeNo('TAK');
      await tx.query(
        `INSERT INTO takaful_policies (
           id, tenant_id, provider_id, policy_no, programme_name, coverage_type,
           contribution_kobo, coverage_amount_kobo, start_date, end_date, status, notes, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::bigint, $8::bigint, $9::date, $10::date, 'active', $11, $12)`,
        [
          id,
          tenantId,
          input.providerId,
          policyNo,
          input.programmeName.trim(),
          input.coverageType,
          input.contributionKobo,
          input.coverageAmountKobo,
          input.startDate,
          input.endDate,
          input.notes?.trim() || null,
          userId,
        ],
      );
      return { id, policyNo, status: 'active' };
    });
  }

  async updateTakafulPolicyStatus(
    tenantId: string,
    id: string,
    status: 'draft' | 'active' | 'expired' | 'cancelled',
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `UPDATE takaful_policies SET status = $2, updated_at = now() WHERE id = $1 RETURNING id`,
        [id, status],
      );
      if (r.rowCount === 0) throw fail('NOT_FOUND', 404, 'Takaful policy not found.');
      return { id, status };
    });
  }

  // ---- Halal Contracts ----------------------------------------------------

  async listHalalContracts(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, contract_no, title, contract_type, counterparty_name, amount_kobo::text,
                start_date::text, end_date::text, terms_summary, shariah_reviewed, status, created_at::text
           FROM halal_contracts ORDER BY created_at DESC`,
      );
      return { contracts: rows };
    });
  }

  async createHalalContract(
    tenantId: string,
    userId: string,
    input: {
      title: string;
      contractType:
        | 'murabahah'
        | 'ijarah'
        | 'mudarabah'
        | 'musharakah'
        | 'istisna'
        | 'salam'
        | 'wakalah'
        | 'qard_hasan';
      counterpartyName: string;
      amountKobo: string;
      startDate: string;
      endDate?: string;
      termsSummary: string;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const id = randomUUID();
      const contractNo = codeNo('HLC');
      await tx.query(
        `INSERT INTO halal_contracts (
           id, tenant_id, contract_no, title, contract_type, counterparty_name, amount_kobo,
           start_date, end_date, terms_summary, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::bigint, $8::date, $9::date, $10, $11)`,
        [
          id,
          tenantId,
          contractNo,
          input.title.trim(),
          input.contractType,
          input.counterpartyName.trim(),
          input.amountKobo,
          input.startDate,
          input.endDate ?? null,
          input.termsSummary.trim(),
          userId,
        ],
      );
      return { id, contractNo, status: 'draft' };
    });
  }

  async updateHalalContract(
    tenantId: string,
    id: string,
    input: {
      status?: 'draft' | 'under_review' | 'approved' | 'active' | 'completed' | 'terminated';
      shariahReviewed?: boolean;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `UPDATE halal_contracts
            SET status = COALESCE($2, status),
                shariah_reviewed = COALESCE($3::boolean, shariah_reviewed),
                updated_at = now()
          WHERE id = $1 RETURNING id, status, shariah_reviewed`,
        [id, input.status ?? null, input.shariahReviewed ?? null],
      );
      if (r.rowCount === 0) throw fail('NOT_FOUND', 404, 'Halal contract not found.');
      return r.rows[0]!;
    });
  }
}
