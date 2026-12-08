import { Inject, Injectable } from '@nestjs/common';
import {
  KYC_CRITERIA,
  MANDATORY_AMANAH_NOTICE,
  type FacilityStatus,
  type KycCriterionKey,
  type KycStatus,
  type RecordInactiveWeekInput,
  type RepaymentStatus,
  type ReviewKycInput,
  type SubmitKycInput,
} from '@barakah/contracts';
import type { PoolClient } from 'pg';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { type Env, ENV } from '../config/env.js';
import { checkUpload } from '../files/upload-policy.js';
import { AttachmentsService } from '../attachments/attachments.service.js';
import { DbService } from '../db/db.service.js';
import {
  deriveComplianceInput,
  diffCalendarDays,
  type AfcrStateRow,
  type FacilityComplianceRow,
  type RepaymentComplianceRow,
} from './afcr-engine.js';
import {
  calculateAmanahIndex,
  type AmanahScoreResult,
  type KycRecordInput,
} from './amanah-scoring.js';

export interface KycCriterionView {
  id: string | null;
  criterion: KycCriterionKey;
  label: string;
  points: number;
  mandatory: boolean;
  status: KycStatus;
  referenceNo: string | null;
  evidenceNote: string | null;
  attachmentId: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewReason: string | null;
  expiresAt: string | null;
}

export interface AmanahComplianceStateView {
  recoveryEndsAt: string | null;
  recoveryDaysRemaining: number;
  recoveryReason: string | null;
  hasFraudOrComplianceFlag: boolean;
  complianceFlagReason: string | null;
  manualDeductionOverride: number | null;
  manualOverrideExpiresAt: string | null;
  manualOverrideReason: string | null;
}

export interface AmanahSummaryResponse {
  snapshotId: string;
  snapshotDate: string;
  calculatedAt: string;
  score: AmanahScoreResult;
  activeHistoryDays: number;
  kyc: KycCriterionView[];
  inactiveWeeks: Array<{ id: string; weekStart: string; reason: string }>;
  complianceState: AmanahComplianceStateView;
  notice: string;
}

const todayIso = (): string => new Date().toISOString().slice(0, 10);

@Injectable()
export class AmanahService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
    @Inject(AttachmentsService) private readonly attachments: AttachmentsService,
  ) {}

  async getSummary(tenantId: string): Promise<AmanahSummaryResponse> {
    return this.db.forTenant(tenantId, async (tx) => {
      const asOfDate = todayIso();
      const computed = await this.computeAndPersistSnapshot(tx, tenantId, asOfDate);
      const kyc = await this.loadKycViews(tx);
      const inactiveWeeks = await this.loadInactiveWeeks(tx, asOfDate);
      return {
        snapshotId: computed.snapshotId,
        snapshotDate: asOfDate,
        calculatedAt: computed.calculatedAt,
        score: computed.result,
        activeHistoryDays: computed.activeHistoryDays,
        kyc,
        inactiveWeeks,
        complianceState: computed.complianceState,
        notice: MANDATORY_AMANAH_NOTICE,
      };
    });
  }

  async recalculate(tenantId: string): Promise<AmanahSummaryResponse> {
    return this.getSummary(tenantId);
  }

  async listKyc(tenantId: string): Promise<KycCriterionView[]> {
    return this.db.forTenant(tenantId, (tx) => this.loadKycViews(tx));
  }

  async submitKyc(
    tenantId: string,
    userId: string,
    criterion: KycCriterionKey,
    input: SubmitKycInput,
  ): Promise<KycCriterionView[]> {
    // A check is only worth reviewing with evidence: the first submission must carry a document, a resubmission may
    // rely on the ones already uploaded. Check the file before anything is saved, so a bad file leaves nothing behind.
    if (input.document) {
      const content = Buffer.from(input.document.dataBase64, 'base64');
      checkUpload('attachment', { name: input.document.name, size: content.length, content });
    } else {
      const has = await this.db.forTenant(tenantId, (tx) =>
        tx.query(
          `SELECT 1 FROM kyc_verifications k
            WHERE k.criterion = $1
              AND (k.attachment_id IS NOT NULL
                   OR EXISTS (SELECT 1 FROM attachments a WHERE a.entity_type = 'kyc' AND a.entity_id = k.id))`,
          [criterion],
        ),
      );
      if (!has.rowCount)
        throw new DomainError(
          'KYC_DOCUMENT_REQUIRED',
          422,
          'Upload a supporting document with this verification',
        );
    }
    const views = await this.db.forTenant(tenantId, async (tx) => {
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO kyc_verifications
           (tenant_id, criterion, status, reference_no, evidence_note, attachment_id, submitted_by, submitted_at, review_reason, updated_at)
         VALUES ($1, $2, 'pending', $3, $4, $5, $6, now(), NULL, now())
         ON CONFLICT (tenant_id, criterion) DO UPDATE SET
           status = 'pending',
           reference_no = EXCLUDED.reference_no,
           evidence_note = EXCLUDED.evidence_note,
           attachment_id = COALESCE(EXCLUDED.attachment_id, kyc_verifications.attachment_id),
           submitted_by = EXCLUDED.submitted_by,
           submitted_at = now(),
           review_reason = NULL,
           updated_at = now()
         RETURNING id`,
        [
          tenantId,
          criterion,
          input.referenceNo ?? null,
          input.evidenceNote ?? null,
          input.attachmentId ?? null,
          userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'funding',
        action: 'kyc.submitted',
        category: 'data',
        entityType: 'kyc_verification',
        entityId: inserted.rows[0]!.id,
        changes: {
          criterion: { to: criterion },
          status: { to: 'pending' },
          referenceNo: { to: input.referenceNo ?? null },
        },
      });
      await this.computeAndPersistSnapshot(tx, tenantId, todayIso());
      return { id: inserted.rows[0]!.id, views: await this.loadKycViews(tx) };
    });
    if (!input.document) return views.views;
    await this.attachments.addFor({ tenantId, userId }, 'kyc', views.id, input.document);
    return this.db.forTenant(tenantId, (tx) => this.loadKycViews(tx));
  }

  async reviewKyc(
    tenantId: string,
    reviewerId: string,
    criterion: KycCriterionKey,
    input: ReviewKycInput,
  ): Promise<void> {
    if ((input.decision === 'rejected' || input.decision === 'revoked') && !input.reason?.trim()) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        'A reason is required when rejecting or revoking KYC.',
      );
    }
    await this.db.forTenant(tenantId, async (tx) => {
      const updated = await tx.query<{ id: string }>(
        `UPDATE kyc_verifications
            SET status = $2,
                reviewed_by = $3,
                reviewed_at = now(),
                review_reason = $4,
                expires_at = $5,
                updated_at = now()
          WHERE tenant_id = $1 AND criterion = $6
          RETURNING id`,
        [
          tenantId,
          input.decision,
          reviewerId,
          input.reason ?? null,
          input.expiresAt ?? null,
          criterion,
        ],
      );
      if (updated.rowCount === 0) {
        throw new DomainError('NOT_FOUND', 404, 'KYC submission not found for this criterion.');
      }
      await this.audit.record(tx, {
        module: 'funding',
        action: `kyc.${input.decision}`,
        category: 'data',
        actorType: 'platform_user',
        actorId: reviewerId,
        entityType: 'kyc_verification',
        entityId: updated.rows[0]!.id,
        changes: {
          criterion: { to: criterion },
          status: { to: input.decision },
          reason: { to: input.reason ?? null },
        },
      });
      await this.computeAndPersistSnapshot(tx, tenantId, todayIso());
    });
  }

  async addInactiveWeek(
    tenantId: string,
    userId: string,
    input: RecordInactiveWeekInput,
  ): Promise<{ id: string; weekStart: string; reason: string }> {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query<{ id: string; week_start: string; reason: string }>(
        `INSERT INTO amanah_inactive_weeks (tenant_id, week_start, reason, created_by)
         VALUES ($1, $2::date, $3, $4)
         ON CONFLICT (tenant_id, week_start) DO UPDATE SET reason = EXCLUDED.reason
         RETURNING id, week_start::text, reason`,
        [tenantId, input.weekStart, input.reason, userId],
      );
      await this.computeAndPersistSnapshot(tx, tenantId, todayIso());
      const row = rows[0]!;
      return { id: row.id, weekStart: row.week_start, reason: row.reason };
    });
  }

  async deleteInactiveWeek(tenantId: string, id: string): Promise<void> {
    await this.db.forTenant(tenantId, async (tx) => {
      await tx.query(`DELETE FROM amanah_inactive_weeks WHERE tenant_id = $1 AND id = $2`, [
        tenantId,
        id,
      ]);
      await this.computeAndPersistSnapshot(tx, tenantId, todayIso());
    });
  }

  async tick(): Promise<{ recalculated: number }> {
    const asOfDate = todayIso();
    const { rows: tenants } = await this.db.withoutTenant(async (tx) =>
      tx.query<{ id: string }>(`SELECT id FROM tenants WHERE status = 'active' LIMIT 500`),
    );
    let recalculated = 0;
    for (const t of tenants) {
      await this.db.forTenantJob(t.id, (tx) => this.computeAndPersistSnapshot(tx, t.id, asOfDate));
      recalculated += 1;
    }
    return { recalculated };
  }

  private async loadKycViews(tx: PoolClient): Promise<KycCriterionView[]> {
    const { rows } = await tx.query<{
      id: string;
      criterion: KycCriterionKey;
      status: KycStatus;
      reference_no: string | null;
      evidence_note: string | null;
      attachment_id: string | null;
      submitted_at: string | null;
      reviewed_at: string | null;
      review_reason: string | null;
      expires_at: string | null;
    }>(
      `SELECT id, criterion, status, reference_no, evidence_note, attachment_id,
              submitted_at::text, reviewed_at::text, review_reason, expires_at::text
         FROM kyc_verifications`,
    );
    const byKey = new Map(rows.map((r) => [r.criterion, r]));
    return KYC_CRITERIA.map((def) => {
      const rec = byKey.get(def.key);
      return {
        id: rec?.id ?? null,
        criterion: def.key,
        label: def.label,
        points: def.points,
        mandatory: def.mandatory,
        status: rec?.status ?? 'not_submitted',
        referenceNo: rec?.reference_no ?? null,
        evidenceNote: rec?.evidence_note ?? null,
        attachmentId: rec?.attachment_id ?? null,
        submittedAt: rec?.submitted_at ?? null,
        reviewedAt: rec?.reviewed_at ?? null,
        reviewReason: rec?.review_reason ?? null,
        expiresAt: rec?.expires_at ?? null,
      };
    });
  }

  private async loadInactiveWeeks(
    tx: PoolClient,
    asOfDate: string,
  ): Promise<Array<{ id: string; weekStart: string; reason: string }>> {
    const { rows } = await tx.query<{ id: string; week_start: string; reason: string }>(
      `SELECT id, week_start::text, reason
         FROM amanah_inactive_weeks
        WHERE week_start >= ($1::date - INTERVAL '90 days')
        ORDER BY week_start DESC`,
      [asOfDate],
    );
    return rows.map((r) => ({ id: r.id, weekStart: r.week_start, reason: r.reason }));
  }

  async computeAndPersistSnapshot(
    tx: PoolClient,
    tenantId: string,
    asOfDate: string,
  ): Promise<{
    snapshotId: string;
    calculatedAt: string;
    result: AmanahScoreResult;
    activeHistoryDays: number;
    complianceState: AmanahComplianceStateView;
  }> {
    // 1. Earliest genuine posted transaction date & active history days (invoices, receipts, bills, expenses)
    const historyQ = await tx.query<{ days: number }>(
      `WITH earliest AS (
         SELECT LEAST(
           (SELECT MIN(issue_date) FROM sales_invoices WHERE status = 'issued'),
           (SELECT MIN(received_date) FROM receipts),
           (SELECT MIN(bill_date) FROM bills WHERE status = 'posted'),
           (SELECT MIN(expense_date) FROM expense_claims WHERE status = 'posted')
         ) AS first_date
       )
       SELECT COALESCE(GREATEST(0, ($1::date - first_date)), 0)::int AS days FROM earliest`,
      [asOfDate],
    );
    const activeHistoryDays = historyQ.rows[0]?.days ?? 0;

    // 2. Qualifying weeks in rolling 90-day / 12-week window (excluding drafts & cancelled)
    const weeksQ = await tx.query<{ inc_weeks: number; exp_weeks: number }>(
      `WITH inc AS (
         SELECT date_trunc('week', issue_date)::date AS w
           FROM sales_invoices
          WHERE status = 'issued' AND issue_date > ($1::date - INTERVAL '84 days') AND issue_date <= $1::date
         UNION
         SELECT date_trunc('week', received_date)::date AS w
           FROM receipts
          WHERE received_date > ($1::date - INTERVAL '84 days') AND received_date <= $1::date
       ),
       exp AS (
         SELECT date_trunc('week', bill_date)::date AS w
           FROM bills
          WHERE status = 'posted' AND bill_date > ($1::date - INTERVAL '84 days') AND bill_date <= $1::date
         UNION
         SELECT date_trunc('week', expense_date)::date AS w
           FROM expense_claims
          WHERE status = 'posted' AND expense_date > ($1::date - INTERVAL '84 days') AND expense_date <= $1::date
       )
       SELECT (SELECT COUNT(*)::int FROM inc) AS inc_weeks,
              (SELECT COUNT(*)::int FROM exp) AS exp_weeks`,
      [asOfDate],
    );

    const inactiveQ = await tx.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
         FROM amanah_inactive_weeks
        WHERE week_start > ($1::date - INTERVAL '84 days') AND week_start <= $1::date`,
      [asOfDate],
    );

    // 3. Record quality: share of non-cancelled invoices/bills/expenses that are cleanly posted
    const qualityQ = await tx.query<{ posted: number; total: number }>(
      `SELECT
         (SELECT COUNT(*)::int FROM sales_invoices WHERE status = 'issued' AND issue_date > ($1::date - INTERVAL '90 days'))
         + (SELECT COUNT(*)::int FROM bills WHERE status = 'posted' AND bill_date > ($1::date - INTERVAL '90 days'))
         + (SELECT COUNT(*)::int FROM expense_claims WHERE status = 'posted' AND expense_date > ($1::date - INTERVAL '90 days')) AS posted,
         (SELECT COUNT(*)::int FROM sales_invoices WHERE status <> 'cancelled' AND issue_date > ($1::date - INTERVAL '90 days'))
         + (SELECT COUNT(*)::int FROM bills WHERE status <> 'cancelled' AND bill_date > ($1::date - INTERVAL '90 days'))
         + (SELECT COUNT(*)::int FROM expense_claims WHERE expense_date > ($1::date - INTERVAL '90 days')) AS total`,
      [asOfDate],
    );
    const totalDocs = qualityQ.rows[0]?.total ?? 0;
    const postedDocs = qualityQ.rows[0]?.posted ?? 0;
    const recordQualityRatio = totalDocs > 0 ? postedDocs / totalDocs : 0;

    // 4. Virtual account / bank utilisation & reconciliation (rolling 90 days)
    const bankQ = await tx.query<{
      va_in: string;
      va_out: string;
      recon_cnt: number;
      elig_cnt: number;
    }>(
      `SELECT
         COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0)::text AS va_in,
         COALESCE(SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END), 0)::text AS va_out,
         COUNT(*) FILTER (WHERE matched_journal_line_id IS NOT NULL OR booked_entry_id IS NOT NULL)::int AS recon_cnt,
         COUNT(*)::int AS elig_cnt
       FROM bank_statement_lines
      WHERE txn_date > ($1::date - INTERVAL '90 days') AND txn_date <= $1::date`,
      [asOfDate],
    );
    const receiptsTotalQ = await tx.query<{ total: string }>(
      `SELECT COALESCE(SUM(amount), 0)::text AS total
         FROM receipts
        WHERE received_date > ($1::date - INTERVAL '90 days') AND received_date <= $1::date`,
      [asOfDate],
    );
    const outflowsTotalQ = await tx.query<{ total: string }>(
      `SELECT (
         COALESCE((SELECT SUM(total) FROM bills WHERE status = 'posted' AND bill_date > ($1::date - INTERVAL '90 days') AND bill_date <= $1::date), 0)
         + COALESCE((SELECT SUM(amount) FROM expense_claims WHERE status = 'posted' AND expense_date > ($1::date - INTERVAL '90 days') AND expense_date <= $1::date), 0)
       )::text AS total`,
      [asOfDate],
    );

    const vaInflowKobo = BigInt(bankQ.rows[0]?.va_in ?? '0');
    const vaOutflowKobo = BigInt(bankQ.rows[0]?.va_out ?? '0');
    const receiptsKobo = BigInt(receiptsTotalQ.rows[0]?.total ?? '0');
    const recordedOutflowsKobo = BigInt(outflowsTotalQ.rows[0]?.total ?? '0');
    const totalInflowKobo = vaInflowKobo > receiptsKobo ? vaInflowKobo : receiptsKobo;
    const totalOutflowKobo =
      vaOutflowKobo > recordedOutflowsKobo ? vaOutflowKobo : recordedOutflowsKobo;

    // 5. KYC records
    const kycQ = await tx.query<{
      criterion: KycCriterionKey;
      status: KycStatus;
      expires_at: string | null;
    }>(`SELECT criterion, status, expires_at::text FROM kyc_verifications`);
    const kycInputs: KycRecordInput[] = kycQ.rows.map((r) => ({
      criterion: r.criterion,
      status: r.status,
      expiresAt: r.expires_at,
    }));

    // 6. Yesterday's qualifying streak
    const prevQ = await tx.query<{ qualifying_streak_days: number }>(
      `SELECT qualifying_streak_days
         FROM amanah_index_snapshots
        WHERE snapshot_date = ($1::date - INTERVAL '1 day')::date`,
      [asOfDate],
    );
    const previousQualifyingStreakDays = prevQ.rows[0]?.qualifying_streak_days ?? 0;

    // 7. Live AFCR state, facilities, and repayment schedules (tenant-scoped via RLS)
    const facQ = await tx.query<{
      id: string;
      status: FacilityStatus;
      completed_on_time: boolean;
      had_arrears: boolean;
    }>(`SELECT id, status, completed_on_time, had_arrears FROM financing_facilities`);
    const facilities: FacilityComplianceRow[] = facQ.rows.map((r) => ({
      id: r.id,
      status: r.status,
      completedOnTime: r.completed_on_time,
      hadArrears: r.had_arrears,
    }));

    const repQ = await tx.query<{
      facility_id: string;
      due_date: string;
      amount_due_kobo: string;
      amount_paid_kobo: string;
      status: RepaymentStatus;
    }>(
      `SELECT facility_id, due_date::text, amount_due_kobo::text, amount_paid_kobo::text, status
         FROM financing_repayments`,
    );
    const repayments: RepaymentComplianceRow[] = repQ.rows.map((r) => ({
      facilityId: r.facility_id,
      dueDate: r.due_date,
      amountDueKobo: BigInt(r.amount_due_kobo),
      amountPaidKobo: BigInt(r.amount_paid_kobo),
      status: r.status,
    }));

    const stateQ = await tx.query<{
      recovery_ends_at: string | null;
      recovery_reason: string | null;
      has_fraud_or_compliance_flag: boolean;
      compliance_flag_reason: string | null;
      manual_deduction_override: string | null;
      manual_override_expires_at: string | null;
      manual_override_reason: string | null;
    }>(
      `SELECT recovery_ends_at::text, recovery_reason, has_fraud_or_compliance_flag,
              compliance_flag_reason, manual_deduction_override::text,
              manual_override_expires_at::text, manual_override_reason
         FROM afcr_compliance_state
        LIMIT 1`,
    );
    const rawState = stateQ.rows[0];
    const afcrState: AfcrStateRow | null = rawState
      ? {
          recoveryEndsAt: rawState.recovery_ends_at,
          recoveryReason: rawState.recovery_reason,
          hasFraudOrComplianceFlag: rawState.has_fraud_or_compliance_flag,
          complianceFlagReason: rawState.compliance_flag_reason,
          manualDeductionOverride:
            rawState.manual_deduction_override !== null
              ? Number(rawState.manual_deduction_override)
              : null,
          manualOverrideExpiresAt: rawState.manual_override_expires_at,
          manualOverrideReason: rawState.manual_override_reason,
        }
      : null;

    const compliance = deriveComplianceInput({
      asOfDate,
      facilities,
      repayments,
      state: afcrState,
    });

    const result = calculateAmanahIndex({
      asOfDate,
      gate: {
        minScore: this.env.FUNDING_MIN_AMANAH_SCORE,
        minHistoryDays: this.env.FUNDING_MIN_HISTORY_DAYS,
        minStreakDays: this.env.FUNDING_MIN_STREAK_DAYS,
      },
      activeHistoryDays,
      previousQualifyingStreakDays,
      incomeQualifyingWeeks: weeksQ.rows[0]?.inc_weeks ?? 0,
      expenditureQualifyingWeeks: weeksQ.rows[0]?.exp_weeks ?? 0,
      documentedInactiveWeeks: inactiveQ.rows[0]?.cnt ?? 0,
      recordQualityRatio,
      vaInflowKobo,
      totalInflowKobo,
      vaOutflowKobo,
      totalOutflowKobo,
      reconciledCount: bankQ.rows[0]?.recon_cnt ?? 0,
      eligibleTransactionCount: bankQ.rows[0]?.elig_cnt ?? 0,
      kyc: kycInputs,
      compliance,
    });

    const snapRow = (
      await tx.query<{ id: string; calculated_at: string }>(
        `INSERT INTO amanah_index_snapshots (
         tenant_id, snapshot_date, records_score, va_score, kyc_score,
         base_score, compliance_deduction, effective_score,
         readiness_band, compliance_classification,
         qualifying_streak_days, active_history_days, mandatory_kyc_complete,
         eligible_to_apply, application_locked, lock_reasons, breakdown, calculated_at
       ) VALUES (
         $1, $2::date, $3, $4, $5,
         $6, $7, $8,
         $9, $10,
         $11, $12, $13,
         $14, $15, $16::jsonb, $17::jsonb, now()
       )
       ON CONFLICT (tenant_id, snapshot_date) DO UPDATE SET
         records_score = EXCLUDED.records_score,
         va_score = EXCLUDED.va_score,
         kyc_score = EXCLUDED.kyc_score,
         base_score = EXCLUDED.base_score,
         compliance_deduction = EXCLUDED.compliance_deduction,
         effective_score = EXCLUDED.effective_score,
         readiness_band = EXCLUDED.readiness_band,
         compliance_classification = EXCLUDED.compliance_classification,
         qualifying_streak_days = EXCLUDED.qualifying_streak_days,
         active_history_days = EXCLUDED.active_history_days,
         mandatory_kyc_complete = EXCLUDED.mandatory_kyc_complete,
         eligible_to_apply = EXCLUDED.eligible_to_apply,
         application_locked = EXCLUDED.application_locked,
         lock_reasons = EXCLUDED.lock_reasons,
         breakdown = EXCLUDED.breakdown,
         calculated_at = now()
       RETURNING id, calculated_at::text`,
        [
          tenantId,
          asOfDate,
          result.recordsScore,
          result.vaScore,
          result.kycScore,
          result.baseScore,
          result.complianceDeduction,
          result.effectiveScore,
          result.readinessBand,
          result.complianceClassification,
          result.qualifyingStreakDays,
          activeHistoryDays,
          result.mandatoryKycComplete,
          result.eligibleToApply,
          result.applicationLocked,
          JSON.stringify(result.lockReasons),
          JSON.stringify({
            incomeScore: result.incomeScore,
            expenditureScore: result.expenditureScore,
            recordQualityScore: result.recordQualityScore,
            vaInflowScore: result.vaInflowScore,
            vaOutflowScore: result.vaOutflowScore,
            reconciliationScore: result.reconciliationScore,
          }),
        ],
      )
    ).rows[0]!;

    const recoveryEndsAt = afcrState?.recoveryEndsAt ?? null;
    const recoveryDaysRemaining =
      recoveryEndsAt && recoveryEndsAt > asOfDate
        ? Math.max(0, diffCalendarDays(recoveryEndsAt, asOfDate))
        : 0;

    return {
      snapshotId: snapRow.id,
      calculatedAt: snapRow.calculated_at,
      result,
      activeHistoryDays,
      complianceState: {
        recoveryEndsAt,
        recoveryDaysRemaining,
        recoveryReason: afcrState?.recoveryReason ?? null,
        hasFraudOrComplianceFlag: Boolean(afcrState?.hasFraudOrComplianceFlag),
        complianceFlagReason: afcrState?.complianceFlagReason ?? null,
        manualDeductionOverride: compliance.manualDeductionOverride ?? null,
        manualOverrideExpiresAt: afcrState?.manualOverrideExpiresAt ?? null,
        manualOverrideReason: afcrState?.manualOverrideReason ?? null,
      },
    };
  }
}
