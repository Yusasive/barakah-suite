import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  AfcrAdjustmentType,
  ConfirmDefaultInput,
  CreateDirectFacilityInput,
  CreatePartnerInput,
  DecideAfcrAdjustmentInput,
  DisburseFacilityInput,
  DisputeCategory,
  DisputeStatus,
  FacilityStatus,
  FacilityStructure,
  AfcrApplicationStatus as FundingApplicationStatus,
  FundingNeed,
  InstitutionType,
  RejectionCategory,
  RepaymentStatus,
  RequestAfcrAdjustmentInput,
  ResolveDisputeInput,
  ReviewFundingApplicationInput,
  UpdatePartnerInput,
  VerifyRepaymentInput,
} from '@barakah/contracts';
import { AmanahService } from '../../amanah/amanah.service.js';
import {
  addMonthsClamped,
  computeRecoveryEndDate,
  diffCalendarDays,
  generateRepaymentSchedule,
} from '../../amanah/afcr-engine.js';
import { DomainError } from '../../common/domain-error.js';
import { PlatformAuditService } from './platform-audit.service.js';
import type { StaffProfile } from './platform-auth.service.js';
import { PlatformDbService } from './platform-db.service.js';
import { pageSql, type Page } from './paging.js';
import { staffCan } from './staff-permissions.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

@Injectable()
export class PlatformFundingService {
  constructor(
    @Inject(PlatformDbService) private readonly pdb: PlatformDbService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
    @Inject(AmanahService) private readonly amanah: AmanahService,
  ) {}

  // ---------------------------------------------------------------- Partners

  async listPartners() {
    return this.pdb.tx(async (tx) => {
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
        created_at: string;
      }>(
        `SELECT id, name, code, institution_type, supported_structures,
                min_amount_kobo::text, max_amount_kobo::text, contact_email, status, created_at::text
           FROM financing_partners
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
        createdAt: r.created_at,
      }));
    });
  }

  async createPartner(staff: StaffProfile, input: CreatePartnerInput, ip?: string) {
    return this.pdb.tx(async (tx) => {
      try {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO financing_partners (
             name, code, institution_type, supported_structures, min_amount_kobo, max_amount_kobo, contact_email
           ) VALUES ($1, $2, $3, $4::text[], $5::bigint, $6::bigint, $7)
           RETURNING id`,
          [
            input.name,
            input.code,
            input.institutionType,
            input.supportedStructures,
            input.minAmountKobo,
            input.maxAmountKobo,
            input.contactEmail ?? null,
          ],
        );
        const id = rows[0]!.id;
        await this.audit.record(tx, staff, {
          action: 'funding_partner_created',
          entityType: 'financing_partner',
          entityId: id,
          summary: `Added financing partner ${input.name} (${input.code})`,
          ip,
        });
        return { id };
      } catch (e) {
        if ((e as { code?: string }).code === '23505') {
          throw fail('CONFLICT', 409, 'A partner with that name or code already exists.');
        }
        throw e;
      }
    });
  }

  async updatePartner(staff: StaffProfile, id: string, input: UpdatePartnerInput, ip?: string) {
    return this.pdb.tx(async (tx) => {
      const existing = await tx.query<{
        name: string;
        min_amount_kobo: string;
        max_amount_kobo: string;
      }>(
        `SELECT name, min_amount_kobo::text, max_amount_kobo::text FROM financing_partners WHERE id = $1`,
        [id],
      );
      if (existing.rowCount === 0) throw fail('NOT_FOUND', 404, 'Partner not found.');
      const nextMin = BigInt(input.minAmountKobo ?? existing.rows[0]!.min_amount_kobo);
      const nextMax = BigInt(input.maxAmountKobo ?? existing.rows[0]!.max_amount_kobo);
      if (nextMax < nextMin) {
        throw fail('VALIDATION_ERROR', 400, 'Maximum amount must be at least minimum amount.');
      }

      await tx.query(
        `UPDATE financing_partners
            SET name = COALESCE($2, name),
                institution_type = COALESCE($3, institution_type),
                supported_structures = COALESCE($4::text[], supported_structures),
                min_amount_kobo = COALESCE($5::bigint, min_amount_kobo),
                max_amount_kobo = COALESCE($6::bigint, max_amount_kobo),
                contact_email = CASE WHEN $7::boolean THEN $8 ELSE contact_email END,
                status = COALESCE($9, status),
                updated_at = now()
          WHERE id = $1`,
        [
          id,
          input.name ?? null,
          input.institutionType ?? null,
          input.supportedStructures ?? null,
          input.minAmountKobo ?? null,
          input.maxAmountKobo ?? null,
          input.contactEmail !== undefined,
          input.contactEmail ?? null,
          input.status ?? null,
        ],
      );

      await this.audit.record(tx, staff, {
        action: 'funding_partner_updated',
        entityType: 'financing_partner',
        entityId: id,
        summary: `Updated financing partner ${input.name ?? existing.rows[0]!.name}`,
        ip,
      });
      return { ok: true };
    });
  }

  // ---------------------------------------------------------------- Applications

  async listApplications(status = 'all', page: Page = { limit: 50, offset: 0 }) {
    return this.pdb.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        tenant_id: string;
        company_name: string;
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
      }>(
        `SELECT count(*) OVER()::int AS total_count, a.id, a.tenant_id, t.name AS company_name, a.application_no,
                a.partner_id, p.name AS partner_name, a.funding_need, a.facility_structure,
                a.title, a.purpose, a.requested_amount_kobo::text, a.preferred_tenure_months,
                a.status, a.rejection_category, a.decision_note,
                a.snapshot_effective_score::text, a.snapshot_compliance_classification,
                a.submitted_at::text, a.reviewed_at::text, a.created_at::text
           FROM financing_applications a
           JOIN tenants t ON t.id = a.tenant_id
           LEFT JOIN financing_partners p ON p.id = a.partner_id
          WHERE ($1 = 'all' OR a.status = $1)
          ORDER BY a.submitted_at ASC NULLS LAST, a.created_at DESC
          ${pageSql(page)}`,
        [status],
      );
      return withTotal(
        rows,
        rows.map((r) => ({
          id: r.id,
          tenantId: r.tenant_id,
          companyName: r.company_name,
          applicationNo: r.application_no,
          partnerId: r.partner_id,
          partnerName: r.partner_name,
          fundingNeed: r.funding_need,
          facilityStructure: r.facility_structure,
          title: r.title,
          purpose: r.purpose,
          requestedAmountKobo: r.requested_amount_kobo,
          preferredTenureMonths: r.preferred_tenure_months,
          status: r.status,
          rejectionCategory: r.rejection_category,
          decisionNote: r.decision_note,
          snapshotEffectiveScore:
            r.snapshot_effective_score !== null ? Number(r.snapshot_effective_score) : null,
          snapshotComplianceClassification: r.snapshot_compliance_classification,
          submittedAt: r.submitted_at,
          reviewedAt: r.reviewed_at,
          createdAt: r.created_at,
        })),
      );
    });
  }

  async reviewApplication(
    staff: StaffProfile,
    id: string,
    input: ReviewFundingApplicationInput,
    ip?: string,
  ) {
    return this.pdb.tx(async (tx) => {
      const existing = await tx.query<{
        id: string;
        tenant_id: string;
        application_no: string;
        status: FundingApplicationStatus;
        company_name: string;
      }>(
        `SELECT a.id, a.tenant_id, a.application_no, a.status, t.name AS company_name
           FROM financing_applications a
           JOIN tenants t ON t.id = a.tenant_id
          WHERE a.id = $1
          FOR UPDATE OF a`,
        [id],
      );
      if (existing.rowCount === 0) throw fail('NOT_FOUND', 404, 'Financing application not found.');
      const app = existing.rows[0]!;

      if (
        app.status === 'draft' ||
        app.status === 'withdrawn' ||
        app.status === 'disbursed' ||
        app.status === 'rejected'
      ) {
        throw fail('INVALID_STATE', 409, `Cannot review an application in ${app.status} status.`);
      }

      if (input.partnerId) {
        const p = await tx.query(`SELECT id FROM financing_partners WHERE id = $1`, [
          input.partnerId,
        ]);
        if (p.rowCount === 0)
          throw fail('NOT_FOUND', 404, 'Selected partner institution not found.');
      }

      const nextStatusMap: Record<
        ReviewFundingApplicationInput['action'],
        FundingApplicationStatus
      > = {
        start_review: 'under_review',
        request_info: 'more_info_needed',
        approve: 'approved',
        reject: 'rejected',
      };
      const nextStatus = nextStatusMap[input.action];

      await tx.query(
        `UPDATE financing_applications
            SET status = $2,
                partner_id = COALESCE($3, partner_id),
                rejection_category = $4,
                decision_note = COALESCE($5, decision_note),
                reviewed_by = $6,
                reviewed_at = now(),
                updated_at = now()
          WHERE id = $1`,
        [
          id,
          nextStatus,
          input.partnerId ?? null,
          input.action === 'reject' ? (input.rejectionCategory ?? 'other') : null,
          input.decisionNote ?? null,
          staff.id,
        ],
      );

      await this.audit.record(tx, staff, {
        action: `funding_application_${nextStatus}`,
        entityType: 'financing_application',
        entityId: id,
        summary: `Application ${app.application_no} (${app.company_name}) -> ${nextStatus}${input.decisionNote ? `: ${input.decisionNote}` : ''}`,
        ip,
      });

      return { status: nextStatus };
    });
  }

  async disburseFromApplication(
    staff: StaffProfile,
    applicationId: string,
    input: DisburseFacilityInput,
    ip?: string,
  ) {
    const out = await this.pdb.tx(async (tx) => {
      const appQ = await tx.query<{
        id: string;
        tenant_id: string;
        application_no: string;
        status: FundingApplicationStatus;
        company_name: string;
      }>(
        `SELECT a.id, a.tenant_id, a.application_no, a.status, t.name AS company_name
           FROM financing_applications a
           JOIN tenants t ON t.id = a.tenant_id
          WHERE a.id = $1
          FOR UPDATE OF a`,
        [applicationId],
      );
      if (appQ.rowCount === 0) throw fail('NOT_FOUND', 404, 'Financing application not found.');
      const app = appQ.rows[0]!;
      if (app.status !== 'approved') {
        throw fail(
          'INVALID_STATE',
          409,
          'Only approved applications can be disbursed into a facility.',
        );
      }

      const facilityId = await this.insertFacilityAndSchedule(tx, staff, {
        tenantId: app.tenant_id,
        applicationId: app.id,
        companyName: app.company_name,
        input,
        ip,
      });

      await tx.query(
        `UPDATE financing_applications
            SET status = 'disbursed', partner_id = $2, updated_at = now()
          WHERE id = $1`,
        [app.id, input.partnerId],
      );

      return { facilityId, tenantId: app.tenant_id };
    });

    await this.amanah.recalculate(out.tenantId);
    return { id: out.facilityId, status: 'active' as const };
  }

  async createDirectFacility(staff: StaffProfile, input: CreateDirectFacilityInput, ip?: string) {
    const out = await this.pdb.tx(async (tx) => {
      const tQ = await tx.query<{ name: string }>(`SELECT name FROM tenants WHERE id = $1`, [
        input.tenantId,
      ]);
      if (tQ.rowCount === 0) throw fail('NOT_FOUND', 404, 'Company not found.');

      const facilityId = await this.insertFacilityAndSchedule(tx, staff, {
        tenantId: input.tenantId,
        applicationId: null,
        companyName: tQ.rows[0]!.name,
        input,
        ip,
      });
      return { facilityId, tenantId: input.tenantId };
    });

    await this.amanah.recalculate(out.tenantId);
    return { id: out.facilityId, status: 'active' as const };
  }

  private async insertFacilityAndSchedule(
    tx: Parameters<PlatformDbService['tx']>[0] extends (tx: infer T) => unknown ? T : never,
    staff: StaffProfile,
    params: {
      tenantId: string;
      applicationId: string | null;
      companyName: string;
      input: DisburseFacilityInput;
      ip?: string;
    },
  ): Promise<string> {
    const { tenantId, applicationId, companyName, input, ip } = params;
    const pQ = await tx.query(`SELECT id FROM financing_partners WHERE id = $1`, [input.partnerId]);
    if (pQ.rowCount === 0) throw fail('NOT_FOUND', 404, 'Partner institution not found.');

    const principal = BigInt(input.principalAmountKobo);
    const markup = BigInt(input.markupAmountKobo);
    const totalRepayable = principal + markup;
    const maturityDate = addMonthsClamped(input.firstDueDate, input.tenureMonths - 1);

    let facilityId: string;
    try {
      const res = await tx.query<{ id: string }>(
        `INSERT INTO financing_facilities (
           tenant_id, application_id, partner_id, facility_ref, facility_structure,
           principal_amount_kobo, markup_amount_kobo, total_repayable_kobo, tenure_months,
           disbursed_at, maturity_date, status, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6::bigint, $7::bigint, $8::bigint, $9, $10::date, $11::date, 'active', $12)
         RETURNING id`,
        [
          tenantId,
          applicationId,
          input.partnerId,
          input.facilityRef,
          input.facilityStructure,
          principal.toString(),
          markup.toString(),
          totalRepayable.toString(),
          input.tenureMonths,
          input.disbursedAt,
          maturityDate,
          staff.id,
        ],
      );
      facilityId = res.rows[0]!.id;
    } catch (e) {
      if ((e as { code?: string }).code === '23505') {
        throw fail(
          'CONFLICT',
          409,
          'A facility with this reference already exists for this company.',
        );
      }
      throw e;
    }

    const schedule = generateRepaymentSchedule({
      totalRepayableKobo: totalRepayable,
      tenureMonths: input.tenureMonths,
      firstDueDate: input.firstDueDate,
    });

    for (const inst of schedule) {
      await tx.query(
        `INSERT INTO financing_repayments (
           tenant_id, facility_id, instalment_no, due_date, amount_due_kobo
         ) VALUES ($1, $2, $3, $4::date, $5::bigint)`,
        [tenantId, facilityId, inst.instalmentNo, inst.dueDate, inst.amountDueKobo.toString()],
      );
    }

    await this.audit.record(tx, staff, {
      action: 'funding_facility_disbursed',
      entityType: 'financing_facility',
      entityId: facilityId,
      summary: `Disbursed ${input.facilityStructure} facility ${input.facilityRef} for ${companyName} (${input.tenureMonths} months)`,
      ip,
    });

    return facilityId;
  }

  // ---------------------------------------------------------------- Facilities & Repayments

  async listFacilities(status = 'all', page: Page = { limit: 50, offset: 0 }) {
    const today = new Date().toISOString().slice(0, 10);
    return this.pdb.tx(async (tx) => {
      const facQ = await tx.query<{
        id: string;
        tenant_id: string;
        company_name: string;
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
        `SELECT count(*) OVER()::int AS total_count, f.id, f.tenant_id, t.name AS company_name, f.partner_id, p.name AS partner_name,
                f.facility_ref, f.facility_structure,
                f.principal_amount_kobo::text, f.markup_amount_kobo::text,
                f.total_repayable_kobo::text, f.tenure_months,
                f.disbursed_at::text, f.maturity_date::text, f.status,
                f.completed_on_time, f.had_arrears, f.default_reason, f.repaid_at::text
           FROM financing_facilities f
           JOIN tenants t ON t.id = f.tenant_id
           JOIN financing_partners p ON p.id = f.partner_id
          WHERE ($1 = 'all' OR f.status = $1)
          ORDER BY f.disbursed_at DESC, f.created_at DESC
          ${pageSql(page)}`,
        [status],
      );

      const ids = facQ.rows.map((f) => f.id);
      const repsByFacility = new Map<
        string,
        Array<{
          id: string;
          instalmentNo: number;
          dueDate: string;
          amountDueKobo: string;
          amountPaidKobo: string;
          status: RepaymentStatus;
          effectiveStatus: RepaymentStatus;
          daysOverdue: number;
          paidAt: string | null;
          paymentReference: string | null;
          maxDaysOverdue: number;
          resolvedAt: string | null;
        }>
      >();

      if (ids.length > 0) {
        const repQ = await tx.query<{
          id: string;
          facility_id: string;
          instalment_no: number;
          due_date: string;
          amount_due_kobo: string;
          amount_paid_kobo: string;
          status: RepaymentStatus;
          paid_at: string | null;
          payment_reference: string | null;
          max_days_overdue: number;
          resolved_at: string | null;
        }>(
          `SELECT id, facility_id, instalment_no, due_date::text,
                  amount_due_kobo::text, amount_paid_kobo::text, status,
                  paid_at::text, payment_reference, max_days_overdue, resolved_at::text
             FROM financing_repayments
            WHERE facility_id = ANY($1::uuid[])
            ORDER BY instalment_no ASC`,
          [ids],
        );

        const openIds = new Set(
          facQ.rows
            .filter(
              (f) =>
                f.status === 'active' || f.status === 'defaulted' || f.status === 'restructured',
            )
            .map((f) => f.id),
        );

        for (const r of repQ.rows) {
          const unpaid = BigInt(r.amount_paid_kobo) < BigInt(r.amount_due_kobo);
          const pastDue =
            openIds.has(r.facility_id) &&
            unpaid &&
            r.status !== 'paid' &&
            r.status !== 'waived' &&
            r.due_date < today;
          const daysOverdue = pastDue ? Math.max(0, diffCalendarDays(today, r.due_date)) : 0;
          const list = repsByFacility.get(r.facility_id) ?? [];
          list.push({
            id: r.id,
            instalmentNo: r.instalment_no,
            dueDate: r.due_date,
            amountDueKobo: r.amount_due_kobo,
            amountPaidKobo: r.amount_paid_kobo,
            status: r.status,
            effectiveStatus: pastDue ? 'overdue' : r.status,
            daysOverdue,
            paidAt: r.paid_at,
            paymentReference: r.payment_reference,
            maxDaysOverdue: r.max_days_overdue,
            resolvedAt: r.resolved_at,
          });
          repsByFacility.set(r.facility_id, list);
        }
      }

      return withTotal(
        facQ.rows,
        facQ.rows.map((f) => ({
          id: f.id,
          tenantId: f.tenant_id,
          companyName: f.company_name,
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
      );
    });
  }

  async verifyRepayment(
    staff: StaffProfile,
    repaymentId: string,
    input: VerifyRepaymentInput,
    ip?: string,
  ) {
    const out = await this.pdb.tx(async (tx) => {
      const q = await tx.query<{
        id: string;
        tenant_id: string;
        facility_id: string;
        instalment_no: number;
        due_date: string;
        amount_due_kobo: string;
        amount_paid_kobo: string;
        status: RepaymentStatus;
        max_days_overdue: number;
        facility_ref: string;
        facility_status: FacilityStatus;
        had_arrears: boolean;
        company_name: string;
      }>(
        `SELECT r.id, r.tenant_id, r.facility_id, r.instalment_no, r.due_date::text,
                r.amount_due_kobo::text, r.amount_paid_kobo::text, r.status, r.max_days_overdue,
                f.facility_ref, f.status AS facility_status, f.had_arrears, t.name AS company_name
           FROM financing_repayments r
           JOIN financing_facilities f ON f.id = r.facility_id
           JOIN tenants t ON t.id = r.tenant_id
          WHERE r.id = $1
          FOR UPDATE OF r, f`,
        [repaymentId],
      );
      if (q.rowCount === 0) throw fail('NOT_FOUND', 404, 'Repayment instalment not found.');
      const row = q.rows[0]!;
      if (row.status === 'paid' || row.status === 'waived') {
        throw fail('INVALID_STATE', 409, 'This instalment is already settled.');
      }
      if (row.facility_status === 'repaid' || row.facility_status === 'written_off') {
        throw fail('INVALID_STATE', 409, `Facility is already ${row.facility_status}.`);
      }

      const amountDue = BigInt(row.amount_due_kobo);
      const nextPaid = BigInt(row.amount_paid_kobo) + BigInt(input.amountPaidKobo);
      if (nextPaid > amountDue) {
        throw fail(
          'VALIDATION_ERROR',
          400,
          'Verified payment exceeds the remaining amount due on this instalment.',
        );
      }

      const daysLate = Math.max(0, diffCalendarDays(input.paidDate, row.due_date));
      const maxDaysOverdue = Math.max(row.max_days_overdue, daysLate);
      const fullyPaid = nextPaid >= amountDue;
      const nextStatus: RepaymentStatus = fullyPaid ? 'paid' : 'partial';
      const resolvedAt = fullyPaid ? input.paidDate : null;
      const hadLate = row.had_arrears || daysLate > 0;

      await tx.query(
        `UPDATE financing_repayments
            SET amount_paid_kobo = $2::bigint,
                status = $3,
                paid_at = $4::date,
                verified_at = now(),
                verified_by = $5,
                payment_reference = $6,
                max_days_overdue = $7,
                resolved_at = $8::date,
                updated_at = now()
          WHERE id = $1`,
        [
          repaymentId,
          nextPaid.toString(),
          nextStatus,
          input.paidDate,
          staff.id,
          input.paymentReference,
          maxDaysOverdue,
          resolvedAt,
        ],
      );

      if (hadLate && !row.had_arrears) {
        await tx.query(
          `UPDATE financing_facilities SET had_arrears = true, updated_at = now() WHERE id = $1`,
          [row.facility_id],
        );
      }

      // If this overdue instalment is now fully settled, enforce post-resolution recovery period (Section 11)
      if (fullyPaid && maxDaysOverdue > 0) {
        const stQ = await tx.query<{ recovery_ends_at: string | null }>(
          `SELECT recovery_ends_at::text FROM afcr_compliance_state WHERE tenant_id = $1 FOR UPDATE`,
          [row.tenant_id],
        );
        const existingEnd = stQ.rows[0]?.recovery_ends_at ?? null;
        const nextRecoveryEnd = computeRecoveryEndDate(
          input.paidDate,
          maxDaysOverdue,
          row.facility_status === 'defaulted',
          existingEnd,
        );
        if (nextRecoveryEnd) {
          await tx.query(
            `INSERT INTO afcr_compliance_state (tenant_id, recovery_ends_at, recovery_reason, updated_at)
             VALUES ($1, $2::date, $3, now())
             ON CONFLICT (tenant_id) DO UPDATE SET
               recovery_ends_at = EXCLUDED.recovery_ends_at,
               recovery_reason = EXCLUDED.recovery_reason,
               updated_at = now()`,
            [
              row.tenant_id,
              nextRecoveryEnd,
              `Post-arrears recovery after resolving ${maxDaysOverdue}-day overdue instalment #${row.instalment_no} on ${row.facility_ref}`,
            ],
          );
        }
      }

      // Auto-complete facility if all instalments are paid or waived
      const remainingQ = await tx.query<{ open_cnt: number }>(
        `SELECT COUNT(*)::int AS open_cnt
           FROM financing_repayments
          WHERE facility_id = $1 AND status NOT IN ('paid', 'waived')`,
        [row.facility_id],
      );
      if (
        remainingQ.rows[0]!.open_cnt === 0 &&
        (row.facility_status === 'active' || row.facility_status === 'restructured')
      ) {
        await tx.query(
          `UPDATE financing_facilities
              SET status = 'repaid',
                  completed_on_time = $2,
                  repaid_at = $3::date,
                  updated_at = now()
            WHERE id = $1`,
          [row.facility_id, !hadLate, input.paidDate],
        );
      }

      await this.audit.record(tx, staff, {
        action: 'funding_repayment_verified',
        entityType: 'financing_repayment',
        entityId: repaymentId,
        summary: `Verified payment (${input.paymentReference}) for ${row.company_name} facility ${row.facility_ref} #${row.instalment_no}`,
        ip,
      });

      return { tenantId: row.tenant_id, status: nextStatus, maxDaysOverdue };
    });

    await this.amanah.recalculate(out.tenantId);
    return { status: out.status, maxDaysOverdue: out.maxDaysOverdue };
  }

  async confirmDefault(
    staff: StaffProfile,
    facilityId: string,
    input: ConfirmDefaultInput,
    ip?: string,
  ) {
    const out = await this.pdb.tx(async (tx) => {
      const q = await tx.query<{
        id: string;
        tenant_id: string;
        facility_ref: string;
        status: FacilityStatus;
        company_name: string;
      }>(
        `SELECT f.id, f.tenant_id, f.facility_ref, f.status, t.name AS company_name
           FROM financing_facilities f
           JOIN tenants t ON t.id = f.tenant_id
          WHERE f.id = $1
          FOR UPDATE OF f`,
        [facilityId],
      );
      if (q.rowCount === 0) throw fail('NOT_FOUND', 404, 'Facility not found.');
      const fac = q.rows[0]!;
      if (fac.status === 'repaid') {
        throw fail('INVALID_STATE', 409, 'A fully repaid facility cannot be marked in default.');
      }

      await tx.query(
        `UPDATE financing_facilities
            SET status = 'defaulted',
                had_arrears = true,
                default_confirmed_at = now(),
                default_confirmed_by = $2,
                default_reason = $3,
                updated_at = now()
          WHERE id = $1`,
        [facilityId, staff.id, input.reason],
      );

      await this.audit.record(tx, staff, {
        action: 'funding_facility_defaulted',
        entityType: 'financing_facility',
        entityId: facilityId,
        summary: `Confirmed default on facility ${fac.facility_ref} (${fac.company_name}): ${input.reason}`,
        ip,
      });
      return { tenantId: fac.tenant_id };
    });

    await this.amanah.recalculate(out.tenantId);
    return { status: 'defaulted' as const };
  }

  // ---------------------------------------------------------------- Disputes

  async listDisputes(status = 'all', page: Page = { limit: 50, offset: 0 }) {
    return this.pdb.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        tenant_id: string;
        company_name: string;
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
        `SELECT count(*) OVER()::int AS total_count, d.id, d.tenant_id, t.name AS company_name, d.facility_id, f.facility_ref,
                d.repayment_id, d.category, d.description, d.evidence_reference, d.status,
                d.resolution_note, d.created_at::text, d.reviewed_at::text
           FROM financing_disputes d
           JOIN tenants t ON t.id = d.tenant_id
           LEFT JOIN financing_facilities f ON f.id = d.facility_id
          WHERE ($1 = 'all' OR d.status = $1)
          ORDER BY (d.status IN ('open', 'under_review')) DESC, d.created_at ASC
          ${pageSql(page)}`,
        [status],
      );
      return withTotal(
        rows,
        rows.map((d) => ({
          id: d.id,
          tenantId: d.tenant_id,
          companyName: d.company_name,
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
      );
    });
  }

  async resolveDispute(
    staff: StaffProfile,
    disputeId: string,
    input: ResolveDisputeInput,
    ip?: string,
  ) {
    return this.pdb.tx(async (tx) => {
      const q = await tx.query<{ id: string; tenant_id: string; company_name: string }>(
        `SELECT d.id, d.tenant_id, t.name AS company_name
           FROM financing_disputes d
           JOIN tenants t ON t.id = d.tenant_id
          WHERE d.id = $1
          FOR UPDATE OF d`,
        [disputeId],
      );
      if (q.rowCount === 0) throw fail('NOT_FOUND', 404, 'Dispute not found.');
      const d = q.rows[0]!;

      await tx.query(
        `UPDATE financing_disputes
            SET status = $2,
                resolution_note = $3,
                reviewed_by = $4,
                reviewed_at = now(),
                updated_at = now()
          WHERE id = $1`,
        [disputeId, input.status, input.resolutionNote, staff.id],
      );

      await this.audit.record(tx, staff, {
        action: `funding_dispute_${input.status}`,
        entityType: 'financing_dispute',
        entityId: disputeId,
        summary: `Updated dispute for ${d.company_name} -> ${input.status}: ${input.resolutionNote}`,
        ip,
      });

      return { status: input.status };
    });
  }

  // ---------------------------------------------------------------- AFCR Manual Adjustments (Four-Eyes)

  async listAdjustments(
    staff: StaffProfile,
    status = 'all',
    page: Page = { limit: 50, offset: 0 },
  ) {
    const canApprove = staffCan(staff.role, 'funding:approve_override', staff.permissions);
    return this.pdb.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        tenant_id: string;
        company_name: string;
        adjustment_type: AfcrAdjustmentType;
        payload: Record<string, unknown>;
        reason: string;
        evidence_reference: string;
        requested_by: string;
        requested_by_name: string;
        requested_at: string;
        status: 'pending' | 'approved' | 'rejected' | 'cancelled';
        decided_by_name: string | null;
        decided_at: string | null;
        decision_note: string | null;
      }>(
        `SELECT count(*) OVER()::int AS total_count, m.id, m.tenant_id, t.name AS company_name, m.adjustment_type, m.payload,
                m.reason, m.evidence_reference, m.requested_by, m.requested_by_name,
                m.requested_at::text, m.status, m.decided_by_name, m.decided_at::text, m.decision_note
           FROM afcr_manual_adjustments m
           JOIN tenants t ON t.id = m.tenant_id
          WHERE ($1 = 'all' OR m.status = $1)
          ORDER BY (m.status = 'pending') DESC, m.requested_at DESC
          ${pageSql(page)}`,
        [status],
      );
      return withTotal(
        rows,
        rows.map((r) => ({
          id: r.id,
          tenantId: r.tenant_id,
          companyName: r.company_name,
          adjustmentType: r.adjustment_type,
          payload: r.payload,
          reason: r.reason,
          evidenceReference: r.evidence_reference,
          requestedBy: r.requested_by_name,
          requestedById: r.requested_by,
          requestedAt: r.requested_at,
          status: r.status,
          decidedBy: r.decided_by_name,
          decidedAt: r.decided_at,
          decisionNote: r.decision_note,
          mine: r.requested_by === staff.id,
          canDecide: canApprove && r.status === 'pending' && r.requested_by !== staff.id,
        })),
      );
    });
  }

  async requestAdjustment(staff: StaffProfile, input: RequestAfcrAdjustmentInput, ip?: string) {
    return this.pdb.tx(async (tx) => {
      const tQ = await tx.query<{ name: string }>(`SELECT name FROM tenants WHERE id = $1`, [
        input.tenantId,
      ]);
      if (tQ.rowCount === 0) throw fail('NOT_FOUND', 404, 'Company not found.');

      if (input.adjustmentType === 'clear_default' && input.payload.facilityId) {
        const fQ = await tx.query<{ status: FacilityStatus }>(
          `SELECT status FROM financing_facilities WHERE id = $1 AND tenant_id = $2`,
          [input.payload.facilityId, input.tenantId],
        );
        if (fQ.rowCount === 0) {
          throw fail('NOT_FOUND', 404, 'Referenced facility not found for this company.');
        }
        if (fQ.rows[0]!.status !== 'defaulted') {
          throw fail('INVALID_STATE', 409, 'Only a defaulted facility can be cleared.');
        }
      }

      const id = randomUUID();
      await tx.query(
        `INSERT INTO afcr_manual_adjustments (
           id, tenant_id, adjustment_type, payload, reason, evidence_reference,
           requested_by, requested_by_name
         ) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)`,
        [
          id,
          input.tenantId,
          input.adjustmentType,
          JSON.stringify(input.payload ?? {}),
          input.reason,
          input.evidenceReference,
          staff.id,
          staff.name,
        ],
      );

      await this.audit.record(tx, staff, {
        action: 'afcr_adjustment_requested',
        entityType: 'afcr_manual_adjustment',
        entityId: id,
        summary: `Requested AFCR adjustment (${input.adjustmentType}) for ${tQ.rows[0]!.name}. Evidence: ${input.evidenceReference}. Reason: ${input.reason}`,
        ip,
      });

      return { id, status: 'pending' as const };
    });
  }

  async decideAdjustment(
    staff: StaffProfile,
    id: string,
    input: DecideAfcrAdjustmentInput,
    ip?: string,
  ) {
    const out = await this.pdb.tx(async (tx) => {
      const q = await tx.query<{
        id: string;
        tenant_id: string;
        adjustment_type: AfcrAdjustmentType;
        payload: Record<string, unknown>;
        reason: string;
        evidence_reference: string;
        requested_by: string;
        requested_by_name: string;
        status: string;
        company_name: string;
      }>(
        `SELECT m.*, t.name AS company_name
           FROM afcr_manual_adjustments m
           JOIN tenants t ON t.id = m.tenant_id
          WHERE m.id = $1
          FOR UPDATE OF m`,
        [id],
      );
      if (q.rowCount === 0) throw fail('NOT_FOUND', 404, 'Adjustment request not found.');
      const adj = q.rows[0]!;
      if (adj.status !== 'pending') {
        throw fail('ALREADY_DECIDED', 409, 'This adjustment request has already been decided.');
      }
      if (adj.requested_by === staff.id) {
        throw fail(
          'SAME_PERSON',
          403,
          'Someone else must approve or reject a manual adjustment request you submitted.',
        );
      }

      if (input.decision === 'approved') {
        await this.applyAdjustment(tx, staff, adj);
      }

      await tx.query(
        `UPDATE afcr_manual_adjustments
            SET status = $2,
                decided_by = $3,
                decided_by_name = $4,
                decided_at = now(),
                decision_note = $5
          WHERE id = $1`,
        [id, input.decision, staff.id, staff.name, input.decisionNote ?? null],
      );

      await this.audit.record(tx, staff, {
        action:
          input.decision === 'approved' ? 'afcr_adjustment_approved' : 'afcr_adjustment_rejected',
        entityType: 'afcr_manual_adjustment',
        entityId: id,
        summary: `${input.decision === 'approved' ? 'Approved' : 'Rejected'} AFCR adjustment (${adj.adjustment_type}) for ${adj.company_name}, requested by ${adj.requested_by_name}${input.decisionNote ? `. Note: ${input.decisionNote}` : ''}`,
        ip,
      });

      return { tenantId: adj.tenant_id, decision: input.decision };
    });

    if (out.decision === 'approved') {
      await this.amanah.recalculate(out.tenantId);
    }
    return { status: out.decision };
  }

  async cancelAdjustment(staff: StaffProfile, id: string, ip?: string) {
    return this.pdb.tx(async (tx) => {
      const q = await tx.query<{ id: string; requested_by: string; status: string }>(
        `SELECT id, requested_by, status FROM afcr_manual_adjustments WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (q.rowCount === 0) throw fail('NOT_FOUND', 404, 'Adjustment request not found.');
      const adj = q.rows[0]!;
      if (adj.status !== 'pending') {
        throw fail('ALREADY_DECIDED', 409, 'This adjustment request is no longer pending.');
      }
      if (
        adj.requested_by !== staff.id &&
        !staffCan(staff.role, 'funding:approve_override', staff.permissions)
      ) {
        throw fail(
          'FORBIDDEN',
          403,
          'Only the requester or a super admin can withdraw this request.',
        );
      }
      await tx.query(
        `UPDATE afcr_manual_adjustments
            SET status = 'cancelled', decided_by = $2, decided_by_name = $3, decided_at = now()
          WHERE id = $1`,
        [id, staff.id, staff.name],
      );
      await this.audit.record(tx, staff, {
        action: 'afcr_adjustment_cancelled',
        entityType: 'afcr_manual_adjustment',
        entityId: id,
        summary: 'Withdrew pending AFCR adjustment request',
        ip,
      });
      return { status: 'cancelled' as const };
    });
  }

  private async applyAdjustment(
    tx: Parameters<PlatformDbService['tx']>[0] extends (tx: infer T) => unknown ? T : never,
    staff: StaffProfile,
    adj: {
      tenant_id: string;
      adjustment_type: AfcrAdjustmentType;
      payload: Record<string, unknown>;
      reason: string;
    },
  ) {
    const p = adj.payload ?? {};
    switch (adj.adjustment_type) {
      case 'waive_recovery': {
        const recoveryEndsAt = typeof p.recoveryEndsAt === 'string' ? p.recoveryEndsAt : null;
        await tx.query(
          `INSERT INTO afcr_compliance_state (tenant_id, recovery_ends_at, recovery_reason, updated_at)
           VALUES ($1, $2::date, $3, now())
           ON CONFLICT (tenant_id) DO UPDATE SET
             recovery_ends_at = EXCLUDED.recovery_ends_at,
             recovery_reason = EXCLUDED.recovery_reason,
             updated_at = now()`,
          [adj.tenant_id, recoveryEndsAt, recoveryEndsAt ? adj.reason : null],
        );
        break;
      }
      case 'set_compliance_flag': {
        const flagReason =
          typeof p.flagReason === 'string' && p.flagReason ? p.flagReason : adj.reason;
        await tx.query(
          `INSERT INTO afcr_compliance_state (
             tenant_id, has_fraud_or_compliance_flag, compliance_flag_reason,
             compliance_flag_set_at, compliance_flag_set_by, updated_at
           ) VALUES ($1, true, $2, now(), $3, now())
           ON CONFLICT (tenant_id) DO UPDATE SET
             has_fraud_or_compliance_flag = true,
             compliance_flag_reason = EXCLUDED.compliance_flag_reason,
             compliance_flag_set_at = now(),
             compliance_flag_set_by = EXCLUDED.compliance_flag_set_by,
             updated_at = now()`,
          [adj.tenant_id, flagReason, staff.id],
        );
        break;
      }
      case 'clear_compliance_flag': {
        await tx.query(
          `INSERT INTO afcr_compliance_state (
             tenant_id, has_fraud_or_compliance_flag, compliance_flag_reason, updated_at
           ) VALUES ($1, false, NULL, now())
           ON CONFLICT (tenant_id) DO UPDATE SET
             has_fraud_or_compliance_flag = false,
             compliance_flag_reason = NULL,
             updated_at = now()`,
          [adj.tenant_id],
        );
        break;
      }
      case 'override_deduction': {
        const deduction = typeof p.deduction === 'number' ? p.deduction : 0;
        const expiresAt = typeof p.expiresAt === 'string' ? p.expiresAt : null;
        await tx.query(
          `INSERT INTO afcr_compliance_state (
             tenant_id, manual_deduction_override, manual_override_expires_at,
             manual_override_reason, manual_override_approved_by, updated_at
           ) VALUES ($1, $2, $3::date, $4, $5, now())
           ON CONFLICT (tenant_id) DO UPDATE SET
             manual_deduction_override = EXCLUDED.manual_deduction_override,
             manual_override_expires_at = EXCLUDED.manual_override_expires_at,
             manual_override_reason = EXCLUDED.manual_override_reason,
             manual_override_approved_by = EXCLUDED.manual_override_approved_by,
             updated_at = now()`,
          [adj.tenant_id, deduction, expiresAt, adj.reason, staff.id],
        );
        break;
      }
      case 'clear_default': {
        const facilityId = typeof p.facilityId === 'string' ? p.facilityId : null;
        if (!facilityId)
          throw fail('VALIDATION_ERROR', 400, 'Facility ID is required to clear default.');
        const res = await tx.query(
          `UPDATE financing_facilities
              SET status = CASE WHEN repaid_at IS NOT NULL THEN 'repaid' ELSE 'active' END,
                  default_confirmed_at = NULL,
                  default_confirmed_by = NULL,
                  default_reason = NULL,
                  updated_at = now()
            WHERE id = $1 AND tenant_id = $2 AND status = 'defaulted'`,
          [facilityId, adj.tenant_id],
        );
        if (res.rowCount === 0) {
          throw fail('NOT_FOUND', 404, 'Defaulted facility not found.');
        }
        break;
      }
    }
  }
}

/** A page of rows plus how many there are in all, read from the count(*) OVER() column (OPS-04). */
function withTotal<T>(raw: readonly object[], rows: T[]) {
  const first = raw[0] as { total_count?: unknown } | undefined;
  return { rows, total: first ? Number(first.total_count) : 0 };
}
