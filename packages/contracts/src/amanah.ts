import { z } from 'zod';

export const KYC_CRITERIA = [
  { key: 'business_profile', label: 'Business profile verification', points: 3, mandatory: true },
  {
    key: 'owner_nin',
    label: 'Business owner identity verification (NIN)',
    points: 5,
    mandatory: true,
  },
  { key: 'cac_registration', label: 'CAC registration verification', points: 7, mandatory: true },
  { key: 'tax_id', label: 'Tax ID (TIN) verification', points: 5, mandatory: true },
  {
    key: 'business_address',
    label: 'Business address verification (utility bill)',
    points: 5,
    mandatory: true,
  },
  {
    key: 'bank_bvn',
    label: 'Bank account ownership verification (BVN)',
    points: 5,
    mandatory: true,
  },
] as const;

export type KycCriterionKey = (typeof KYC_CRITERIA)[number]['key'];

export const KYC_STATUSES = [
  'not_submitted',
  'pending',
  'approved',
  'rejected',
  'expired',
  'revoked',
] as const;
export type KycStatus = (typeof KYC_STATUSES)[number];

export const READINESS_BANDS = [
  'foundation',
  'developing',
  'progressing',
  'finance_ready',
  'advanced',
] as const;
export type ReadinessBand = (typeof READINESS_BANDS)[number];

export const COMPLIANCE_CLASSIFICATIONS = [
  'first_time_applicant',
  'compliant',
  'proven',
  'distinguished',
  'under_recovery',
  'non_compliant',
  'restricted',
] as const;
export type ComplianceClassification = (typeof COMPLIANCE_CLASSIFICATIONS)[number];

export const MANDATORY_AMANAH_NOTICE =
  'Qualification to apply for financing through Barakah Suite does not guarantee financing. ' +
  'All financing applications are subject to the respective bank’s independent assessment, ' +
  'eligibility requirements and final approval. Repayment behaviour, overdue obligations and ' +
  'verified financing history may affect the Barakah Amanah Index and eligibility for future ' +
  'financing applications.';

export const kycCriterionSchema = z.enum([
  'business_profile',
  'owner_nin',
  'cac_registration',
  'tax_id',
  'business_address',
  'bank_bvn',
]);

export const submitKycSchema = z.object({
  referenceNo: z
    .string({ error: 'Enter the reference or registration number' })
    .trim()
    .min(2, 'Enter the reference or registration number')
    .max(120),
  evidenceNote: z.string().trim().max(500).optional(),
  attachmentId: z.string().uuid().optional(),
  /** the supporting document, sent with the submission; required unless the check already has one */
  document: z
    .object({
      name: z.string().trim().min(1).max(200),
      // 10 MB of file is about 13.4 MB as base64
      dataBase64: z.string().min(1).max(14_000_000),
    })
    .strict()
    .optional(),
});

export const reviewKycSchema = z.object({
  decision: z.enum(['approved', 'rejected', 'revoked']),
  reason: z.string().trim().max(500).optional(),
  expiresAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export const recordInactiveWeekSchema = z.object({
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().min(4).max(300),
});

export type SubmitKycInput = z.infer<typeof submitKycSchema>;
export type ReviewKycInput = z.infer<typeof reviewKycSchema>;
export type RecordInactiveWeekInput = z.infer<typeof recordInactiveWeekSchema>;
