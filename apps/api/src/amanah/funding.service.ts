import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  AfcrApplicationStatus as FundingApplicationStatus,
  CreateDisputeInput,
  CreateFundingApplicationInput,
  DisputeCategory,
  DisputeStatus,
  FacilityStatus,
  FacilityStructure,
  FundingNeed,
  InstitutionType,
  RejectionCategory,
  RepaymentStatus,
  SubmitFundingApplicationInput,
  UpdateFundingApplicationInput,
} from '@barakah/contracts';
import type { PoolClient } from 'pg';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { DbService } from '../db/db.service.js';
import { diffCalendarDays } from './afcr-engine.js';
import { AmanahService, type AmanahComplianceStateView } from './amanah.service.js';

export interface FinancingPartnerView {
  id: string;
  name: string;
  code: string;
  institutionType: InstitutionType;
  supportedStructures: FacilityStructure[];
  minAmountKobo: string;
  maxAmountKobo: string;
  contactEmail: string | null;
  status: string;
}

export interface FundingApplicationView {
  id: string;
  applicationNo: string;
  partnerId: string | null;
  partnerName: string | null;
  fundingNeed: FundingNeed;
  facilityStructure: FacilityStructure;
  title: string;
  purpose: string;
  requestedAmountKobo: string;
  preferredTenureMonths: number;
  status: FundingApplicationStatus;
  rejectionCategory: RejectionCategory | null;
  decisionNote: string | null;
  snapshotEffectiveScore: number | null;
  snapshotComplianceClassification: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FacilityRepaymentView {
  id: string;
  facilityId: string;
  instalmentNo: number;
  dueDate: string;
  amountDueKobo: string;
  amountPaidKobo: string;
  status: RepaymentStatus;
  effectiveStatus: RepaymentStatus;
  daysOverdue: number;
  paidAt: string | null;
  verifiedAt: string | null;
  paymentReference: string | null;
  maxDaysOverdue: number;
  resolvedAt: string | null;
}

export interface FinancingFacilityView {
  id: string;
  applicationId: string | null;
  partnerId: string;
  partnerName: string;
  facilityRef: string;
  facilityStructure: FacilityStructure;
  principalAmountKobo: string;
  markupAmountKobo: string;
  totalRepayableKobo: string;
  tenureMonths: number;
  disbursedAt: string;
  maturityDate: string;
  status: FacilityStatus;
  completedOnTime: boolean;
  hadArrears: boolean;
  defaultReason: string | null;
  repaidAt: string | null;
  repayments: FacilityRepaymentView[];
}

export interface FinancingDisputeView {
  id: string;
  facilityId: string | null;
  facilityRef: string | null;
  repaymentId: string | null;
  category: DisputeCategory;
  description: string;
  evidenceReference: string | null;
  status: DisputeStatus;
  resolutionNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface FundingOverviewResponse {
  applications: FundingApplicationView[];
  facilities: FinancingFacilityView[];
  disputes: FinancingDisputeView[];
  complianceState: AmanahComplianceStateView;
}

const todayIso = (): string => new Date().toISOString().slice(0, 10);

function nextAppNo(): string {
  const year = new Date().getUTCFullYear();
  const suffix = randomBytes(3).toString('hex').toUpperCase();
  return `FIN-${year}-${suffix}`;
}

@Injectable()
export class FundingService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AmanahService) private readonly amanah: AmanahService,
  ) {}

  async listPartners(tenantId: string): Promise<FinancingPartnerView[]> {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        name: string;
        code: string;
        institution_type: InstitutionType;
        supported_structures: FacilityStructure[];
        min_amount_kobo: string;
        max_amount_kobo: string;
        contact_email: string | null;
        status: string;
      }>(
        `SELECT id, name, code, institution_type, supported_structures,
                min_amount_kobo::text, max_amount_kobo::text, contact_email, status
           FROM financing_partners
          WHERE status = 'active'
          ORDER BY name ASC`,
      );
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        code: r.code,
        institutionType: r.institution_type,
        supportedStructures: r.supported_structures,
        minAmountKobo: r.min_amount_kobo,
        maxAmountKobo: r.max_amount_kobo,
        contactEmail: r.contact_email,
        status: r.status,
      }));
    });
  }

  async getOverview(tenantId: string): Promise<FundingOverviewResponse> {
    return this.db.forTenant(tenantId, async (tx) => {
      const asOfDate = todayIso();
      const computed = await this.amanah.computeAndPersistSnapshot(tx, tenantId, asOfDate);

      const appQ = await tx.query<{
        id: string;
        application_no: string;
        partner_id: string | null;
        partner_name: string | null;
        funding_need: FundingNeed;
        facility_structure: FacilityStructure;
        title: string;
        purpose: string;
        requested_amount_kobo: string;
        preferred_tenure_months: number;
        status: FundingApplicationStatus;
        rejection_category: RejectionCategory | null;
        decision_note: string | null;
        snapshot_effective_score: string | null;
        snapshot_compliance_classification: string | null;
        submitted_at: string | null;
        reviewed_at: string | null;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT a.id, a.application_no, a.partner_id, p.name AS partner_name,
                a.funding_need, a.facility_structure, a.title, a.purpose,
                a.requested_amount_kobo::text, a.preferred_tenure_months, a.status,
                a.rejection_category, a.decision_note,
                a.snapshot_effective_score::text, a.snapshot_compliance_classification,
                a.submitted_at::text, a.reviewed_at::text, a.created_at::text, a.updated_at::text
           FROM financing_applications a
           LEFT JOIN financing_partners p ON p.id = a.partner_id
          ORDER BY a.created_at DESC`,
      );

      const facQ = await tx.query<{
        id: string;
        application_id: string | null;
        partner_id: string;
        partner_name: string;
        facility_ref: string;
        facility_structure: FacilityStructure;
        principal_amount_kobo: string;
        markup_amount_kobo: string;
        total_repayable_kobo: string;
        tenure_months: number;
        disbursed_at: string;
        maturity_date: string;
        status: FacilityStatus;
        completed_on_time: boolean;
        had_arrears: boolean;
        default_reason: string | null;
        repaid_at: string | null;
      }>(
        `SELECT f.id, f.application_id, f.partner_id, p.name AS partner_name,
                f.facility_ref, f.facility_structure,
                f.principal_amount_kobo::text, f.markup_amount_kobo::text,
                f.total_repayable_kobo::text, f.tenure_months,
                f.disbursed_at::text, f.maturity_date::text, f.status,
                f.completed_on_time, f.had_arrears, f.default_reason, f.repaid_at::text
           FROM financing_facilities f
           JOIN financing_partners p ON p.id = f.partner_id
          ORDER BY f.disbursed_at DESC, f.created_at DESC`,
      );

      const repQ = await tx.query<{
        id: string;
        facility_id: string;
        instalment_no: number;
        due_date: string;
        amount_due_kobo: string;
        amount_paid_kobo: string;
        status: RepaymentStatus;
        paid_at: string | null;
        verified_at: string | null;
        payment_reference: string | null;
        max_days_overdue: number;
        resolved_at: string | null;
      }>(
        `SELECT id, facility_id, instalment_no, due_date::text,
                amount_due_kobo::text, amount_paid_kobo::text, status,
                paid_at::text, verified_at::text, payment_reference,
                max_days_overdue, resolved_at::text
           FROM financing_repayments
          ORDER BY instalment_no ASC`,
      );

      const openFacilityIds = new Set(
        facQ.rows
          .filter(
            (f) => f.status === 'active' || f.status === 'defaulted' || f.status === 'restructured',
          )
          .map((f) => f.id),
      );

      const repsByFacility = new Map<string, FacilityRepaymentView[]>();
      for (const r of repQ.rows) {
        const unpaid = BigInt(r.amount_paid_kobo) < BigInt(r.amount_due_kobo);
        const isPastDue =
          openFacilityIds.has(r.facility_id) &&
          unpaid &&
          r.status !== 'paid' &&
          r.status !== 'waived' &&
          r.due_date < asOfDate;
        const daysOverdue = isPastDue ? Math.max(0, diffCalendarDays(asOfDate, r.due_date)) : 0;
        const effectiveStatus: RepaymentStatus = isPastDue ? 'overdue' : r.status;
        const item: FacilityRepaymentView = {
          id: r.id,
          facilityId: r.facility_id,
          instalmentNo: r.instalment_no,
          dueDate: r.due_date,
          amountDueKobo: r.amount_due_kobo,
          amountPaidKobo: r.amount_paid_kobo,
          status: r.status,
          effectiveStatus,
          daysOverdue,
          paidAt: r.paid_at,
          verifiedAt: r.verified_at,
          paymentReference: r.payment_reference,
          maxDaysOverdue: r.max_days_overdue,
          resolvedAt: r.resolved_at,
        };
        const arr = repsByFacility.get(r.facility_id) ?? [];
        arr.push(item);
        repsByFacility.set(r.facility_id, arr);
      }

      const dispQ = await tx.query<{
        id: string;
        facility_id: string | null;
        facility_ref: string | null;
        repayment_id: string | null;
        category: DisputeCategory;
        description: string;
        evidence_reference: string | null;
        status: DisputeStatus;
        resolution_note: string | null;
        created_at: string;
        reviewed_at: string | null;
      }>(
        `SELECT d.id, d.facility_id, f.facility_ref, d.repayment_id,
                d.category, d.description, d.evidence_reference, d.status,
                d.resolution_note, d.created_at::text, d.reviewed_at::text
           FROM financing_disputes d
           LEFT JOIN financing_facilities f ON f.id = d.facility_id
          ORDER BY d.created_at DESC`,
      );

      return {
        applications: appQ.rows.map((a) => ({
          id: a.id,
          applicationNo: a.application_no,
          partnerId: a.partner_id,
          partnerName: a.partner_name,
          fundingNeed: a.funding_need,
          facilityStructure: a.facility_structure,
          title: a.title,
          purpose: a.purpose,
          requestedAmountKobo: a.requested_amount_kobo,
          preferredTenureMonths: a.preferred_tenure_months,
          status: a.status,
          rejectionCategory: a.rejection_category,
          decisionNote: a.decision_note,
          snapshotEffectiveScore:
            a.snapshot_effective_score !== null ? Number(a.snapshot_effective_score) : null,
          snapshotComplianceClassification: a.snapshot_compliance_classification,
          submittedAt: a.submitted_at,
          reviewedAt: a.reviewed_at,
          createdAt: a.created_at,
          updatedAt: a.updated_at,
        })),
        facilities: facQ.rows.map((f) => ({
          id: f.id,
          applicationId: f.application_id,
          partnerId: f.partner_id,
          partnerName: f.partner_name,
          facilityRef: f.facility_ref,
          facilityStructure: f.facility_structure,
          principalAmountKobo: f.principal_amount_kobo,
          markupAmountKobo: f.markup_amount_kobo,
          totalRepayableKobo: f.total_repayable_kobo,
          tenureMonths: f.tenure_months,
          disbursedAt: f.disbursed_at,
          maturityDate: f.maturity_date,
          status: f.status,
          completedOnTime: f.completed_on_time,
          hadArrears: f.had_arrears,
          defaultReason: f.default_reason,
          repaidAt: f.repaid_at,
          repayments: repsByFacility.get(f.id) ?? [],
        })),
        disputes: dispQ.rows.map((d) => ({
          id: d.id,
          facilityId: d.facility_id,
          facilityRef: d.facility_ref,
          repaymentId: d.repayment_id,
          category: d.category,
          description: d.description,
          evidenceReference: d.evidence_reference,
          status: d.status,
          resolutionNote: d.resolution_note,
          createdAt: d.created_at,
          reviewedAt: d.reviewed_at,
        })),
        complianceState: computed.complianceState,
      };
    });
  }

  async createApplication(
    tenantId: string,
    userId: string,
    input: CreateFundingApplicationInput,
  ): Promise<{ id: string; applicationNo: string; status: FundingApplicationStatus }> {
    return this.db.forTenant(tenantId, async (tx) => {
      if (input.partnerId) {
        await this.assertActivePartner(tx, input.partnerId);
      }

      const applicationNo = nextAppNo();
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO financing_applications (
           tenant_id, application_no, partner_id, funding_need, facility_structure,
           title, purpose, requested_amount_kobo, preferred_tenure_months, status, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::bigint, $9, 'draft', $10)
         RETURNING id`,
        [
          tenantId,
          applicationNo,
          input.partnerId ?? null,
          input.fundingNeed,
          input.facilityStructure,
          input.title,
          input.purpose,
          input.requestedAmountKobo,
          input.preferredTenureMonths,
          userId,
        ],
      );
      const id = rows[0]!.id;

      await this.audit.record(tx, {
        module: 'funding',
        action: 'funding_application.created',
        category: 'data',
        entityType: 'financing_application',
        entityId: id,
        changes: {
          applicationNo: { to: applicationNo },
          facilityStructure: { to: input.facilityStructure },
          requestedAmountKobo: { to: input.requestedAmountKobo },
        },
      });

      if (input.submit) {
        await this.executeSubmission(tx, tenantId, userId, id);
        return { id, applicationNo, status: 'submitted' };
      }

      return { id, applicationNo, status: 'draft' };
    });
  }

  async updateApplication(
    tenantId: string,
    id: string,
    input: UpdateFundingApplicationInput,
  ): Promise<{ ok: true }> {
    return this.db.forTenant(tenantId, async (tx) => {
      const existing = await tx.query<{ status: FundingApplicationStatus }>(
        `SELECT status FROM financing_applications WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (existing.rowCount === 0) {
        throw new DomainError('NOT_FOUND', 404, 'Financing application not found.');
      }
      const status = existing.rows[0]!.status;
      if (status !== 'draft' && status !== 'more_info_needed') {
        throw new DomainError(
          'INVALID_STATE',
          409,
          'Only draft applications or applications awaiting more information can be edited.',
        );
      }
      if (input.partnerId) {
        await this.assertActivePartner(tx, input.partnerId);
      }

      await tx.query(
        `UPDATE financing_applications
            SET partner_id = CASE WHEN $2::boolean THEN $3 ELSE partner_id END,
                funding_need = COALESCE($4, funding_need),
                facility_structure = COALESCE($5, facility_structure),
                title = COALESCE($6, title),
                purpose = COALESCE($7, purpose),
                requested_amount_kobo = COALESCE($8::bigint, requested_amount_kobo),
                preferred_tenure_months = COALESCE($9, preferred_tenure_months),
                updated_at = now()
          WHERE id = $1`,
        [
          id,
          input.partnerId !== undefined,
          input.partnerId ?? null,
          input.fundingNeed ?? null,
          input.facilityStructure ?? null,
          input.title ?? null,
          input.purpose ?? null,
          input.requestedAmountKobo ?? null,
          input.preferredTenureMonths ?? null,
        ],
      );
      await this.audit.record(tx, {
        module: 'funding',
        action: 'funding_application.updated',
        category: 'data',
        entityType: 'financing_application',
        entityId: id,
      });
      return { ok: true };
    });
  }

  async submitApplication(
    tenantId: string,
    userId: string,
    id: string,
    _input: SubmitFundingApplicationInput,
  ): Promise<{ status: FundingApplicationStatus; effectiveScore: number }> {
    return this.db.forTenant(tenantId, async (tx) => {
      const score = await this.executeSubmission(tx, tenantId, userId, id);
      return { status: 'submitted', effectiveScore: score };
    });
  }

  async withdrawApplication(
    tenantId: string,
    id: string,
  ): Promise<{ status: FundingApplicationStatus }> {
    return this.db.forTenant(tenantId, async (tx) => {
      const existing = await tx.query<{ status: FundingApplicationStatus }>(
        `SELECT status FROM financing_applications WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (existing.rowCount === 0) {
        throw new DomainError('NOT_FOUND', 404, 'Financing application not found.');
      }
      const st = existing.rows[0]!.status;
      if (st === 'disbursed' || st === 'rejected' || st === 'withdrawn') {
        throw new DomainError(
          'INVALID_STATE',
          409,
          `Cannot withdraw an application that is already ${st}.`,
        );
      }
      await tx.query(
        `UPDATE financing_applications SET status = 'withdrawn', updated_at = now() WHERE id = $1`,
        [id],
      );
      await this.audit.record(tx, {
        module: 'funding',
        action: 'funding_application.withdrawn',
        category: 'data',
        entityType: 'financing_application',
        entityId: id,
        changes: { status: { from: st, to: 'withdrawn' } },
      });
      return { status: 'withdrawn' };
    });
  }

  async createDispute(
    tenantId: string,
    userId: string,
    input: CreateDisputeInput,
  ): Promise<{ id: string; status: DisputeStatus }> {
    return this.db.forTenant(tenantId, async (tx) => {
      if (input.facilityId) {
        const f = await tx.query(`SELECT id FROM financing_facilities WHERE id = $1`, [
          input.facilityId,
        ]);
        if (f.rowCount === 0) {
          throw new DomainError('NOT_FOUND', 404, 'Referenced facility not found.');
        }
      }
      if (input.repaymentId) {
        const r = await tx.query<{ facility_id: string }>(
          `SELECT facility_id FROM financing_repayments WHERE id = $1`,
          [input.repaymentId],
        );
        if (r.rowCount === 0) {
          throw new DomainError('NOT_FOUND', 404, 'Referenced instalment not found.');
        }
        if (input.facilityId && r.rows[0]!.facility_id !== input.facilityId) {
          throw new DomainError(
            'VALIDATION_ERROR',
            400,
            'Selected instalment does not belong to the selected facility.',
          );
        }
      }

      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO financing_disputes (
           tenant_id, facility_id, repayment_id, category, description, evidence_reference, raised_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id`,
        [
          tenantId,
          input.facilityId ?? null,
          input.repaymentId ?? null,
          input.category,
          input.description,
          input.evidenceReference ?? null,
          userId,
        ],
      );
      const id = rows[0]!.id;

      await this.audit.record(tx, {
        module: 'funding',
        action: 'funding_dispute.created',
        category: 'data',
        entityType: 'financing_dispute',
        entityId: id,
        changes: { category: { to: input.category } },
      });

      return { id, status: 'open' };
    });
  }

  private async assertActivePartner(tx: PoolClient, partnerId: string): Promise<void> {
    const res = await tx.query<{ status: string }>(
      `SELECT status FROM financing_partners WHERE id = $1`,
      [partnerId],
    );
    if (res.rowCount === 0 || res.rows[0]!.status !== 'active') {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        'Selected partner institution is unavailable or inactive.',
      );
    }
  }

  private async executeSubmission(
    tx: PoolClient,
    tenantId: string,
    userId: string,
    id: string,
  ): Promise<number> {
    const existing = await tx.query<{ status: FundingApplicationStatus }>(
      `SELECT status FROM financing_applications WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (existing.rowCount === 0) {
      throw new DomainError('NOT_FOUND', 404, 'Financing application not found.');
    }
    const status = existing.rows[0]!.status;
    if (status !== 'draft' && status !== 'more_info_needed') {
      throw new DomainError(
        'INVALID_STATE',
        409,
        'Only draft applications or applications needing more information can be submitted.',
      );
    }

    const asOfDate = todayIso();
    const { result } = await this.amanah.computeAndPersistSnapshot(tx, tenantId, asOfDate);
    if (!result.eligibleToApply || result.applicationLocked) {
      throw new DomainError(
        'APPLICATION_LOCKED',
        409,
        `Financing applications are currently locked: ${result.lockReasons.join(' ')}`,
      );
    }

    await tx.query(
      `UPDATE financing_applications
          SET status = 'submitted',
              snapshot_effective_score = $2,
              snapshot_compliance_classification = $3,
              notice_acknowledged_at = COALESCE(notice_acknowledged_at, now()),
              consent_granted_at = COALESCE(consent_granted_at, now()),
              submitted_by = $4,
              submitted_at = now(),
              updated_at = now()
        WHERE id = $1`,
      [id, result.effectiveScore, result.complianceClassification, userId],
    );

    await this.audit.record(tx, {
      module: 'funding',
      action: 'funding_application.submitted',
      category: 'data',
      entityType: 'financing_application',
      entityId: id,
      changes: {
        status: { from: status, to: 'submitted' },
        effectiveScore: { to: result.effectiveScore },
      },
    });

    return result.effectiveScore;
  }
}
