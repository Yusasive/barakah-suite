import {
  KYC_CRITERIA,
  type ComplianceClassification,
  type KycCriterionKey,
  type KycStatus,
  type ReadinessBand,
} from '@barakah/contracts';

export interface KycRecordInput {
  criterion: KycCriterionKey;
  status: KycStatus;
  expiresAt?: string | null; // YYYY-MM-DD
}

export interface ComplianceInput {
  maxActiveOverdueDays: number;

  confirmedDefault: boolean;

  hasActiveFraudOrComplianceFlag: boolean;

  completedOnTimeFacilities: number;

  hasActiveFacility: boolean;

  recoveryEndsAt?: string | null;

  manualDeductionOverride?: number | null;
}

/** The thresholds a business must meet before it may apply for funding. */
export interface FundingGate {
  minScore: number;
  minHistoryDays: number;
  minStreakDays: number;
}

/** The rules as specified. Lowered per environment with FUNDING_MIN_* (see config/env.ts). */
export const DEFAULT_FUNDING_GATE: FundingGate = {
  minScore: 75,
  minHistoryDays: 90,
  minStreakDays: 30,
};

export interface AmanahScoreInput {
  asOfDate: string;

  /** Defaults to DEFAULT_FUNDING_GATE. */
  gate?: FundingGate;

  activeHistoryDays: number;

  previousQualifyingStreakDays: number;

  // Pillar 1: Financial record management (max 40)

  incomeQualifyingWeeks: number;

  expenditureQualifyingWeeks: number;

  documentedInactiveWeeks: number;

  recordQualityRatio: number;

  // Pillar 2: Virtual account utilisation (max 30)

  vaInflowKobo: bigint;

  totalInflowKobo: bigint;

  vaOutflowKobo: bigint;

  totalOutflowKobo: bigint;

  reconciledCount: number;

  eligibleTransactionCount: number;

  // Pillar 3: KYC & business verification (max 30)
  kyc: KycRecordInput[];

  // AFCR: Financing compliance
  compliance?: ComplianceInput;
}

export interface AmanahScoreResult {
  recordsScore: number;
  incomeScore: number;
  expenditureScore: number;
  recordQualityScore: number;
  vaScore: number;
  vaInflowScore: number;
  vaOutflowScore: number;
  reconciliationScore: number;
  kycScore: number;
  baseScore: number;
  complianceDeduction: number;
  effectiveScore: number;
  readinessBand: ReadinessBand;
  complianceClassification: ComplianceClassification;
  mandatoryKycComplete: boolean;
  qualifyingStreakDays: number;
  eligibleToApply: boolean;
  applicationLocked: boolean;
  lockReasons: string[];
  recommendedRecoveryDays: number;
}

const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n));
const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;

export function evaluateOverdueBand(
  maxActiveOverdueDays: number,
  confirmedDefault: boolean,
): { deduction: number; recoveryDays: number } {
  if (confirmedDefault) return { deduction: 50, recoveryDays: 180 };
  if (maxActiveOverdueDays <= 0) return { deduction: 0, recoveryDays: 0 };
  if (maxActiveOverdueDays <= 7) return { deduction: 5, recoveryDays: 30 };
  if (maxActiveOverdueDays <= 14) return { deduction: 10, recoveryDays: 30 };
  if (maxActiveOverdueDays <= 30) return { deduction: 20, recoveryDays: 60 };
  if (maxActiveOverdueDays <= 60) return { deduction: 30, recoveryDays: 90 };
  return { deduction: 40, recoveryDays: 180 };
}

export function classifyReadinessBand(effectiveScore: number): ReadinessBand {
  if (effectiveScore >= 90) return 'advanced';
  if (effectiveScore >= 75) return 'finance_ready';
  if (effectiveScore >= 60) return 'progressing';
  if (effectiveScore >= 40) return 'developing';
  return 'foundation';
}

export function classifyCompliance(c: ComplianceInput, asOfDate: string): ComplianceClassification {
  if (c.confirmedDefault || c.hasActiveFraudOrComplianceFlag) return 'restricted';
  if (c.maxActiveOverdueDays > 0) return 'non_compliant';
  if (c.recoveryEndsAt && c.recoveryEndsAt > asOfDate) return 'under_recovery';
  if (c.completedOnTimeFacilities >= 2) return 'distinguished';
  if (c.completedOnTimeFacilities === 1) return 'proven';
  if (c.hasActiveFacility) return 'compliant';
  return 'first_time_applicant';
}

export function calculateAmanahIndex(input: AmanahScoreInput): AmanahScoreResult {
  const compliance: ComplianceInput = input.compliance ?? {
    maxActiveOverdueDays: 0,
    confirmedDefault: false,
    hasActiveFraudOrComplianceFlag: false,
    completedOnTimeFacilities: 0,
    hasActiveFacility: false,
    recoveryEndsAt: null,
  };

  // Pillar 1: Financial record management (max 40)
  const inactiveWeeks = clamp(Math.floor(input.documentedInactiveWeeks), 0, 12);
  const eligibleWeeks = Math.max(0, 12 - inactiveWeeks);
  const incomeScore =
    eligibleWeeks === 0 ? 0 : round4(15 * clamp(input.incomeQualifyingWeeks / eligibleWeeks, 0, 1));
  const expenditureScore =
    eligibleWeeks === 0
      ? 0
      : round4(15 * clamp(input.expenditureQualifyingWeeks / eligibleWeeks, 0, 1));
  const recordQualityScore = round4(10 * clamp(input.recordQualityRatio, 0, 1));
  const recordsScore = round4(clamp(incomeScore + expenditureScore + recordQualityScore, 0, 40));

  // Pillar 2: Virtual account utilisation (max 30)
  const vaInflowShare =
    input.totalInflowKobo > 0n
      ? clamp(Number(input.vaInflowKobo) / Number(input.totalInflowKobo), 0, 1)
      : 0;
  const vaOutflowShare =
    input.totalOutflowKobo > 0n
      ? clamp(Number(input.vaOutflowKobo) / Number(input.totalOutflowKobo), 0, 1)
      : 0;
  const reconShare =
    input.eligibleTransactionCount > 0
      ? clamp(input.reconciledCount / input.eligibleTransactionCount, 0, 1)
      : 0;

  const vaInflowScore = round4(12 * vaInflowShare);
  const vaOutflowScore = round4(12 * vaOutflowShare);
  const reconciliationScore = round4(6 * reconShare);
  const vaScore = round4(clamp(vaInflowScore + vaOutflowScore + reconciliationScore, 0, 30));

  // Pillar 3: KYC & business verification (max 30 — points awarded ONLY when approved & unexpired)
  const kycByKey = new Map(input.kyc.map((k) => [k.criterion, k]));
  let kycPoints = 0;
  let mandatoryKycComplete = true;

  for (const def of KYC_CRITERIA) {
    const rec = kycByKey.get(def.key);
    const isExpired = Boolean(rec?.expiresAt && rec.expiresAt < input.asOfDate);
    const isApproved = rec?.status === 'approved' && !isExpired;
    if (isApproved) {
      kycPoints += def.points;
    } else if (def.mandatory) {
      mandatoryKycComplete = false;
    }
  }
  const kycScore = round4(clamp(kycPoints, 0, 30));

  // Base score (0..100)
  const baseScore = round4(clamp(recordsScore + vaScore + kycScore, 0, 100));

  // AFCR deduction & effective score (Sections 7, 8, 11)
  const { deduction: rawComplianceDeduction, recoveryDays: recommendedRecoveryDays } =
    evaluateOverdueBand(compliance.maxActiveOverdueDays, compliance.confirmedDefault);
  const complianceDeduction =
    compliance.manualDeductionOverride != null
      ? round4(clamp(compliance.manualDeductionOverride, 0, 100))
      : rawComplianceDeduction;

  let effectiveScore = Math.max(0, round4(baseScore - complianceDeduction));
  if (!mandatoryKycComplete && effectiveScore > 74) {
    effectiveScore = 74;
  }

  const readinessBand = classifyReadinessBand(effectiveScore);
  const complianceClassification = classifyCompliance(compliance, input.asOfDate);

  // Independent eligibility locks (Sections 7, 8, 11, 14)
  const lockReasons: string[] = [];
  if (!mandatoryKycComplete) {
    lockReasons.push('Complete all mandatory KYC and business verification checks.');
  }
  if (compliance.confirmedDefault) {
    lockReasons.push('Account has a confirmed financing default.');
  } else if (compliance.maxActiveOverdueDays > 0) {
    lockReasons.push(
      `Outstanding overdue obligation (${compliance.maxActiveOverdueDays} day${compliance.maxActiveOverdueDays === 1 ? '' : 's'} overdue).`,
    );
  }
  if (compliance.hasActiveFraudOrComplianceFlag) {
    lockReasons.push('Unresolved material fraud or compliance flag.');
  }
  const inRecovery = Boolean(
    compliance.recoveryEndsAt && compliance.recoveryEndsAt > input.asOfDate,
  );
  if (inRecovery) {
    lockReasons.push(`Post-arrears recovery period active until ${compliance.recoveryEndsAt}.`);
  }

  const gate = input.gate ?? DEFAULT_FUNDING_GATE;
  const meetsDailyQualification =
    effectiveScore >= gate.minScore &&
    mandatoryKycComplete &&
    !compliance.confirmedDefault &&
    compliance.maxActiveOverdueDays === 0 &&
    !compliance.hasActiveFraudOrComplianceFlag;

  const qualifyingStreakDays = meetsDailyQualification ? input.previousQualifyingStreakDays + 1 : 0;

  if (input.activeHistoryDays < gate.minHistoryDays) {
    lockReasons.push(
      `Minimum ${gate.minHistoryDays} days of genuine activity required (${input.activeHistoryDays}/${gate.minHistoryDays} days).`,
    );
  }
  if (effectiveScore < gate.minScore) {
    lockReasons.push(`Effective Amanah Index must be at least ${gate.minScore}.`);
  }
  if (qualifyingStreakDays < gate.minStreakDays) {
    lockReasons.push(
      `Must maintain an effective score of ${gate.minScore}+ for ${gate.minStreakDays} consecutive days (${qualifyingStreakDays}/${gate.minStreakDays} days).`,
    );
  }

  const applicationLocked = lockReasons.length > 0;
  const eligibleToApply = !applicationLocked;

  return {
    recordsScore,
    incomeScore,
    expenditureScore,
    recordQualityScore,
    vaScore,
    vaInflowScore,
    vaOutflowScore,
    reconciliationScore,
    kycScore,
    baseScore,
    complianceDeduction,
    effectiveScore,
    readinessBand,
    complianceClassification,
    mandatoryKycComplete,
    qualifyingStreakDays,
    eligibleToApply,
    applicationLocked,
    lockReasons,
    recommendedRecoveryDays,
  };
}
