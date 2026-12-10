import { z } from 'zod';

const kobo = z.string().regex(/^\d{1,15}$/, 'Amount in kobo, digits only');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export const INSTITUTION_TYPES = [
  'non_interest_bank',
  'microfinance',
  'dfi',
  'cooperative',
  'fintech',
] as const;
export type InstitutionType = (typeof INSTITUTION_TYPES)[number];

export const INSTITUTION_TYPE_LABELS: Record<InstitutionType, string> = {
  non_interest_bank: 'Non-Interest Bank',
  microfinance: 'Islamic Microfinance',
  dfi: 'Development Finance Institution',
  cooperative: 'Cooperative / Takaful',
  fintech: 'Ethical Fintech Partner',
};

export const FACILITY_STRUCTURES = [
  'murabahah',
  'micro_murabahah',
  'ijarah',
  'istisna',
  'qard_hasan',
  'salam',
  'musharakah',
  'mudarabah',
] as const;
export type FacilityStructure = (typeof FACILITY_STRUCTURES)[number];

export const FUNDING_DISCRETION_NOTICE =
  'Qualification to apply for financing does not guarantee financing. Approval remains at the bank’s discretion.';

export const FUNDING_CATEGORIES = [
  {
    key: 'asset_trade',
    name: 'Asset & Trade Financing',
    description: 'Asset purchase, trade supply, equipment leasing, and manufacturing financing.',
  },
  {
    key: 'working_capital',
    name: 'Working Capital & Production Financing',
    description: 'Interest-free goodwill loans and forward commodity production financing.',
  },
  {
    key: 'partnership_investment',
    name: 'Partnership & Investment Financing',
    description: 'Joint equity partnerships and trust-managed investment capital.',
  },
] as const;

export type FundingCategoryKey = (typeof FUNDING_CATEGORIES)[number]['key'];

export const FUNDING_PRODUCTS = [
  {
    key: 'murabaha',
    categoryKey: 'asset_trade',
    name: 'Murabaha',
    shortDescription:
      'Cost-plus asset or inventory financing where verified supplier goods are procured and resold on agreed deferred terms.',
    supplierBased: true,
  },
  {
    key: 'micro_murabaha',
    categoryKey: 'asset_trade',
    name: 'Micro-Murabaha',
    shortDescription:
      'Simplified, smaller-ticket cost-plus trade and stock financing with verified suppliers and configurable limits.',
    supplierBased: true,
  },
  {
    key: 'ijarah',
    categoryKey: 'asset_trade',
    name: 'Ijarah',
    shortDescription:
      'Shari’ah-compliant equipment or asset leasing over a configured lease duration.',
    supplierBased: false,
  },
  {
    key: 'istisna',
    categoryKey: 'asset_trade',
    name: 'Istisna',
    shortDescription:
      'Milestone-based financing for manufacturing, fabrication, or construction projects built to specification.',
    supplierBased: false,
  },
  {
    key: 'qard_hasan',
    categoryKey: 'working_capital',
    name: 'Qard Hasan',
    shortDescription:
      'Benevolent, profit-free liquidity support repayable in principal according to verified business capacity.',
    supplierBased: false,
  },
  {
    key: 'salam',
    categoryKey: 'working_capital',
    name: 'Salam',
    shortDescription:
      'Advance working capital against future delivery of standardised commodities or agricultural produce.',
    supplierBased: false,
  },
  {
    key: 'musharakah',
    categoryKey: 'partnership_investment',
    name: 'Musharakah',
    shortDescription:
      'Joint equity partnership where the business and financier contribute capital and share profit and loss.',
    supplierBased: false,
  },
  {
    key: 'mudarabah',
    categoryKey: 'partnership_investment',
    name: 'Mudarabah',
    shortDescription:
      'Investment partnership where capital is provided for the applicant to manage under a detailed business plan.',
    supplierBased: false,
  },
] as const;

export type FundingProductKey = (typeof FUNDING_PRODUCTS)[number]['key'];

export const FUNDING_STATUSES = [
  'draft',
  'submitted',
  'under_review',
  'additional_info_required',
  'approved',
  'declined',
  'withdrawn',
] as const;

export type FundingApplicationStatus = (typeof FUNDING_STATUSES)[number];

export interface FundingConfig {
  microMurabahaMaxKobo: number;
  microMurabahaSimplified: boolean;
  ijarahLeaseDurations: number[];
  allowWithdrawalStatuses: FundingApplicationStatus[];
  reviewStages: string[];
  approvalRoles: string[];
}

export const DEFAULT_FUNDING_CONFIG: FundingConfig = {
  microMurabahaMaxKobo: 500_000_000, // ₦5,000,000 default
  microMurabahaSimplified: true,
  ijarahLeaseDurations: [6, 12, 18, 24, 36, 48, 60],
  allowWithdrawalStatuses: ['draft', 'submitted', 'additional_info_required'],
  reviewStages: ['submitted', 'under_review', 'additional_info_required', 'approved', 'declined'],
  approvalRoles: ['super_admin', 'finance'],
};

export const fundingProductKeySchema = z.enum([
  'murabaha',
  'micro_murabaha',
  'ijarah',
  'istisna',
  'qard_hasan',
  'salam',
  'musharakah',
  'mudarabah',
]);

export const FACILITY_STRUCTURE_LABELS: Record<FacilityStructure, string> = {
  murabahah: 'Murabahah (Cost-Plus)',
  micro_murabahah: 'Micro-Murabahah',
  ijarah: 'Ijarah (Asset Lease)',
  istisna: 'Istisna (Manufacturing / Project)',
  qard_hasan: 'Qard Hasan (Benevolent Loan)',
  salam: 'Salam (Forward Supply)',
  musharakah: 'Musharakah (Joint Partnership)',
  mudarabah: 'Mudarabah (Profit-Sharing)',
};

export const FUNDING_NEEDS = [
  'working_capital',
  'inventory_stock',
  'equipment_assets',
  'purchase_order',
  'contract_execution',
  'receivables',
  'local_trade',
  'import_export',
  'agriculture',
  'expansion',
  'projects',
  'growth_capital',
  'social_concessionary',
] as const;
export type FundingNeed = (typeof FUNDING_NEEDS)[number];

export const FUNDING_NEED_LABELS: Record<FundingNeed, string> = {
  working_capital: 'Working Capital',
  inventory_stock: 'Inventory & Stock',
  equipment_assets: 'Equipment & Assets',
  purchase_order: 'Purchase Order Financing',
  contract_execution: 'Contract Execution',
  receivables: 'Invoices & Receivables',
  local_trade: 'Local Trade',
  import_export: 'Import & Export Trade',
  agriculture: 'Agriculture & Agribusiness',
  expansion: 'Business Expansion',
  projects: 'Projects & Infrastructure',
  growth_capital: 'Growth Capital',
  social_concessionary: 'Social & Concessionary Finance',
};

export const FUNDING_APPLICATION_STATUSES = [
  'draft',
  'submitted',
  'under_review',
  'more_info_needed',
  'approved',
  'rejected',
  'withdrawn',
  'disbursed',
] as const;
export type AfcrApplicationStatus = (typeof FUNDING_APPLICATION_STATUSES)[number];

export const REJECTION_CATEGORIES = [
  'partner_policy',
  'sector_exposure',
  'documentation_gap',
  'affordability',
  'collateral_or_guarantee',
  'other',
] as const;
export type RejectionCategory = (typeof REJECTION_CATEGORIES)[number];

export const REJECTION_CATEGORY_LABELS: Record<RejectionCategory, string> = {
  partner_policy: 'Partner Institution Policy',
  sector_exposure: 'Sector Exposure Limit',
  documentation_gap: 'Documentation Gap',
  affordability: 'Cash-Flow / Affordability',
  collateral_or_guarantee: 'Collateral or Guarantee Requirement',
  other: 'Other Non-Punitive Commercial Reason',
};

export const FACILITY_STATUSES = [
  'active',
  'repaid',
  'defaulted',
  'written_off',
  'restructured',
] as const;
export type FacilityStatus = (typeof FACILITY_STATUSES)[number];

export const REPAYMENT_STATUSES = ['scheduled', 'partial', 'paid', 'overdue', 'waived'] as const;
export type RepaymentStatus = (typeof REPAYMENT_STATUSES)[number];

export const DISPUTE_CATEGORIES = [
  'payment_not_reflected',
  'incorrect_overdue_days',
  'wrong_amount',
  'default_dispute',
  'recovery_period',
  'other',
] as const;
export type DisputeCategory = (typeof DISPUTE_CATEGORIES)[number];

export const DISPUTE_CATEGORY_LABELS: Record<DisputeCategory, string> = {
  payment_not_reflected: 'Verified Payment Not Reflected',
  incorrect_overdue_days: 'Incorrect Overdue Days Count',
  wrong_amount: 'Incorrect Instalment or Balance Amount',
  default_dispute: 'Contested Default Marker',
  recovery_period: 'Recovery Period Calculation Dispute',
  other: 'Other Compliance Record Dispute',
};

export const DISPUTE_STATUSES = ['open', 'under_review', 'upheld', 'rejected'] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

export const AFCR_ADJUSTMENT_TYPES = [
  'waive_recovery',
  'set_compliance_flag',
  'clear_compliance_flag',
  'override_deduction',
  'clear_default',
] as const;
export type AfcrAdjustmentType = (typeof AFCR_ADJUSTMENT_TYPES)[number];

export const AFCR_ADJUSTMENT_TYPE_LABELS: Record<AfcrAdjustmentType, string> = {
  waive_recovery: 'Waive or Shorten Recovery Period',
  set_compliance_flag: 'Set Material Fraud / Compliance Flag',
  clear_compliance_flag: 'Clear Fraud / Compliance Flag',
  override_deduction: 'Override Compliance Deduction',
  clear_default: 'Clear Confirmed Default Marker',
};

// ---------------------------------------------------------------- Partner schemas

export const createPartnerSchema = z
  .object({
    name: z.string().trim().min(2).max(150),
    code: z
      .string()
      .trim()
      .min(2)
      .max(24)
      .regex(/^[A-Z0-9_-]+$/, 'Use uppercase letters, numbers, hyphens, or underscores'),
    institutionType: z.enum(INSTITUTION_TYPES),
    supportedStructures: z.array(z.enum(FACILITY_STRUCTURES)).min(1),
    minAmountKobo: kobo.default('10000000'),
    maxAmountKobo: kobo.default('10000000000'),
    contactEmail: z.string().trim().email().max(200).optional(),
  })
  .strict()
  .refine((v) => BigInt(v.maxAmountKobo) >= BigInt(v.minAmountKobo), {
    message: 'Maximum amount must be at least the minimum amount',
    path: ['maxAmountKobo'],
  });

export const updatePartnerSchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    institutionType: z.enum(INSTITUTION_TYPES).optional(),
    supportedStructures: z.array(z.enum(FACILITY_STRUCTURES)).min(1).optional(),
    minAmountKobo: kobo.optional(),
    maxAmountKobo: kobo.optional(),
    contactEmail: z.string().trim().email().max(200).nullable().optional(),
    status: z.enum(['active', 'inactive']).optional(),
  })
  .strict();

// ---------------------------------------------------------------- Application schemas

export const createFundingApplicationSchema = z
  .object({
    partnerId: z.string().uuid().nullable().optional(),
    fundingNeed: z.enum(FUNDING_NEEDS),
    facilityStructure: z.enum(FACILITY_STRUCTURES),
    title: z.string().trim().min(3).max(160),
    purpose: z.string().trim().min(10).max(2000),
    requestedAmountKobo: kobo.refine((v) => BigInt(v) > 0n, 'Requested amount must be positive'),
    preferredTenureMonths: z.coerce.number().int().min(1).max(120),
    submit: z.boolean().optional(),
    noticeAcknowledged: z.boolean().optional(),
    consentGranted: z.boolean().optional(),
    /** the version of the Funding Terms the consent window showed */
    termsVersion: z.string().trim().max(60).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.submit) {
      if (v.noticeAcknowledged !== true) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'You must acknowledge the mandatory financing disclosure notice before submitting.',
          path: ['noticeAcknowledged'],
        });
      }
      if (v.consentGranted !== true) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Explicit consent to share financial readiness data is required.',
          path: ['consentGranted'],
        });
      }
    }
  });

export const updateFundingApplicationSchema = z
  .object({
    partnerId: z.string().uuid().nullable().optional(),
    fundingNeed: z.enum(FUNDING_NEEDS).optional(),
    facilityStructure: z.enum(FACILITY_STRUCTURES).optional(),
    title: z.string().trim().min(3).max(160).optional(),
    purpose: z.string().trim().min(10).max(2000).optional(),
    requestedAmountKobo: kobo
      .refine((v) => BigInt(v) > 0n, 'Requested amount must be positive')
      .optional(),
    preferredTenureMonths: z.coerce.number().int().min(1).max(120).optional(),
  })
  .strict();

export const submitFundingApplicationSchema = z
  .object({
    noticeAcknowledged: z.literal(true, {
      error: 'You must acknowledge the mandatory financing disclosure notice.',
    }),
    consentGranted: z.literal(true, {
      error: 'Explicit consent to share your financial profile is required.',
    }),
    termsVersion: z.string().trim().max(60).optional(),
  })
  .strict();

export const reviewFundingApplicationSchema = z
  .object({
    action: z.enum(['start_review', 'request_info', 'approve', 'reject']),
    partnerId: z.string().uuid().optional(),
    rejectionCategory: z.enum(REJECTION_CATEGORIES).optional(),
    decisionNote: z.string().trim().max(1000).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.action === 'reject') {
      if (!v.rejectionCategory) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Select a non-punitive rejection category.',
          path: ['rejectionCategory'],
        });
      }
      if (!v.decisionNote || v.decisionNote.length < 5) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Provide an explanation note (at least 5 characters).',
          path: ['decisionNote'],
        });
      }
    }
    if (v.action === 'request_info' && (!v.decisionNote || v.decisionNote.length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Explain what additional information is needed.',
        path: ['decisionNote'],
      });
    }
  });

// ---------------------------------------------------------------- Facility & repayment schemas

const facilityFields = {
  facilityRef: z.string().trim().min(2).max(80),
  partnerId: z.string().uuid(),
  facilityStructure: z.enum(FACILITY_STRUCTURES),
  principalAmountKobo: kobo.refine((v) => BigInt(v) > 0n, 'Principal must be positive'),
  markupAmountKobo: kobo.default('0'),
  tenureMonths: z.coerce.number().int().min(1).max(120),
  disbursedAt: isoDate,
  firstDueDate: isoDate,
};

export const disburseFacilitySchema = z
  .object(facilityFields)
  .strict()
  .refine((v) => v.facilityStructure !== 'qard_hasan' || BigInt(v.markupAmountKobo) === 0n, {
    message: 'Qard Hasan facilities cannot carry profit markup or fees.',
    path: ['markupAmountKobo'],
  });

export const createDirectFacilitySchema = z
  .object({
    tenantId: z.string().uuid(),
    ...facilityFields,
  })
  .strict()
  .refine((v) => v.facilityStructure !== 'qard_hasan' || BigInt(v.markupAmountKobo) === 0n, {
    message: 'Qard Hasan facilities cannot carry profit markup or fees.',
    path: ['markupAmountKobo'],
  });

export const verifyRepaymentSchema = z
  .object({
    amountPaidKobo: kobo.refine((v) => BigInt(v) > 0n, 'Verified payment amount must be positive'),
    paidDate: isoDate,
    paymentReference: z.string().trim().min(2).max(120),
  })
  .strict();

export const confirmDefaultSchema = z
  .object({
    reason: z.string().trim().min(10).max(1000),
  })
  .strict();

// ---------------------------------------------------------------- Dispute schemas

export const createDisputeSchema = z
  .object({
    facilityId: z.string().uuid().optional(),
    repaymentId: z.string().uuid().optional(),
    category: z.enum(DISPUTE_CATEGORIES),
    description: z.string().trim().min(10).max(2000),
    evidenceReference: z.string().trim().max(200).optional(),
  })
  .strict();

export const resolveDisputeSchema = z
  .object({
    status: z.enum(['under_review', 'upheld', 'rejected']),
    resolutionNote: z.string().trim().min(5).max(1500),
  })
  .strict();

// ---------------------------------------------------------------- AFCR adjustment schemas

export const afcrAdjustmentPayloadSchema = z
  .object({
    facilityId: z.string().uuid().optional(),
    deduction: z.number().min(0).max(100).optional(),
    expiresAt: isoDate.optional(),
    recoveryEndsAt: isoDate.nullable().optional(),
    flagReason: z.string().trim().max(500).optional(),
  })
  .strict();

export const requestAfcrAdjustmentSchema = z
  .object({
    tenantId: z.string().uuid(),
    adjustmentType: z.enum(AFCR_ADJUSTMENT_TYPES),
    reason: z.string().trim().min(10).max(1000),
    evidenceReference: z.string().trim().min(3).max(200),
    payload: afcrAdjustmentPayloadSchema.default({}),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.adjustmentType === 'override_deduction' && v.payload.deduction === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Specify the override deduction value (0-100).',
        path: ['payload', 'deduction'],
      });
    }
    if (v.adjustmentType === 'clear_default' && !v.payload.facilityId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Specify the defaulted facility ID to clear.',
        path: ['payload', 'facilityId'],
      });
    }
  });

export const decideAfcrAdjustmentSchema = z
  .object({
    decision: z.enum(['approved', 'rejected']),
    decisionNote: z.string().trim().max(500).optional(),
  })
  .strict();

export type CreatePartnerInput = z.infer<typeof createPartnerSchema>;
export type UpdatePartnerInput = z.infer<typeof updatePartnerSchema>;
export type CreateFundingApplicationInput = z.infer<typeof createFundingApplicationSchema>;
export type UpdateFundingApplicationInput = z.infer<typeof updateFundingApplicationSchema>;
export type SubmitFundingApplicationInput = z.infer<typeof submitFundingApplicationSchema>;
export type ReviewFundingApplicationInput = z.infer<typeof reviewFundingApplicationSchema>;
export type DisburseFacilityInput = z.infer<typeof disburseFacilitySchema>;
export type CreateDirectFacilityInput = z.infer<typeof createDirectFacilitySchema>;
export type VerifyRepaymentInput = z.infer<typeof verifyRepaymentSchema>;
export type ConfirmDefaultInput = z.infer<typeof confirmDefaultSchema>;
export type CreateDisputeInput = z.infer<typeof createDisputeSchema>;
export type ResolveDisputeInput = z.infer<typeof resolveDisputeSchema>;
export type RequestAfcrAdjustmentInput = z.infer<typeof requestAfcrAdjustmentSchema>;
export type DecideAfcrAdjustmentInput = z.infer<typeof decideAfcrAdjustmentSchema>;

export const fundingStatusSchema = z.enum(FUNDING_STATUSES);

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format');

const murabahaBaseSchema = z.object({
  goodsOrAsset: z.string().trim().min(2, 'Enter the goods or asset required').max(300),
  purchasePurpose: z.string().trim().min(3, 'Enter the purchase purpose').max(500),
  specifications: z.string().trim().max(2000).optional().default(''),
  quantity: z.coerce.number().positive('Quantity must be greater than 0'),
  vendorId: z.string().uuid('Select an active, verified vendor from the Vendor Database'),
  vendorProductId: z.string().uuid().optional().nullable(),
  unitPriceKobo: z.coerce.number().int().nonnegative('Unit price must be 0 or greater'),
  priceSource: z.enum(['vendor_catalogue', 'supplier_quotation']),
  quotationReference: z.string().trim().max(200).optional().default(''),
  supportingNotes: z.string().trim().max(2000).optional().default(''),
});

export const ijarahAnswersSchema = z.object({
  assetOrEquipment: z.string().trim().min(2, 'Enter the asset or equipment required').max(300),
  intendedBusinessUse: z.string().trim().min(3, 'Describe the intended business use').max(1000),
  specifications: z.string().trim().min(2, 'Provide asset specifications').max(2000),
  quantity: z.coerce.number().positive('Quantity must be greater than 0'),
  preferredSupplier: z.string().trim().max(250).optional().default(''),
  estimatedCostKobo: z.coerce.number().int().positive('Estimated cost must be greater than 0'),
  leaseDurationMonths: z.coerce.number().int().positive('Select a preferred lease duration'),
  supportingNotes: z.string().trim().max(2000).optional().default(''),
});

export const istisnaAnswersSchema = z.object({
  itemOrProject: z
    .string()
    .trim()
    .min(2, 'Enter the item to manufacture or project to construct')
    .max(300),
  scopeOfWork: z.string().trim().min(5, 'Provide scope of work / project details').max(3000),
  specifications: z.string().trim().min(3, 'Provide technical specifications').max(2000),
  hasDrawings: z.boolean().default(false),
  quantity: z.coerce.number().positive('Quantity must be greater than 0'),
  qualityStandards: z.string().trim().min(2, 'Specify quality standards').max(1000),
  requiredDeliveryDate: dateStr,
  estimatedCostKobo: z.coerce.number().int().positive('Estimated cost must be greater than 0'),
  contractorDetails: z.string().trim().max(1000).optional().default(''),
  milestones: z.string().trim().min(5, 'List key delivery/payment milestones').max(3000),
  supportingNotes: z.string().trim().max(2000).optional().default(''),
});

export const qardHasanAnswersSchema = z.object({
  amountRequestedKobo: z.coerce.number().int().positive('Amount requested must be greater than 0'),
  purpose: z.string().trim().min(3, 'Enter the financing purpose').max(500),
  intendedUseOfFunds: z.string().trim().min(5, 'Describe intended use of funds').max(2000),
  businessNeed: z.string().trim().min(5, 'Explain the business need').max(2000),
  repaymentCapacitySummary: z
    .string()
    .trim()
    .min(5, 'Describe repayment capacity based on business records')
    .max(2000),
  proposedRepaymentMonths: z.coerce
    .number()
    .int()
    .min(1, 'Repayment period must be at least 1 month')
    .max(120),
  supportingNotes: z.string().trim().max(2000).optional().default(''),
});

export const salamAnswersSchema = z.object({
  commodityOrProduce: z.string().trim().min(2, 'Enter commodity or produce name').max(300),
  quantity: z.coerce.number().positive('Quantity must be greater than 0'),
  unit: z.string().trim().min(1, 'Specify quantity unit (e.g. bags, tonnes)').max(60),
  grade: z.string().trim().min(1, 'Specify commodity grade').max(120),
  qualityAndSpecifications: z.string().trim().min(3, 'Describe quality & specifications').max(2000),
  packaging: z.string().trim().min(2, 'Specify packaging requirements').max(500),
  deliveryDate: dateStr,
  deliveryLocation: z.string().trim().min(3, 'Specify delivery location').max(500),
  productionSourceOrSupplier: z
    .string()
    .trim()
    .min(2, 'Specify production source or supplier')
    .max(500),
  supplyCapacityEvidence: z
    .string()
    .trim()
    .min(3, 'Provide evidence of production or supply capacity')
    .max(2000),
  estimatedCostKobo: z.coerce.number().int().positive('Estimated cost must be greater than 0'),
  supportingNotes: z.string().trim().max(2000).optional().default(''),
});

/**
 * A document the applicant uploaded for one question: the application's attachment it points at.
 * The server checks on submission that the attachment belongs to the application.
 */
const documentRef = (missing: string) =>
  z.object(
    {
      attachmentId: z.string().uuid(missing),
      fileName: z.string().trim().min(1).max(255),
    },
    { error: missing },
  );
export type FundingDocumentRef = { attachmentId: string; fileName: string };

/** The questions answered with an uploaded document, per product, in the order they are asked. */
export const FUNDING_DOCUMENT_FIELDS: Partial<
  Record<FundingProductKey, Array<{ key: string; label: string; accept: string }>>
> = {
  mudarabah: [
    {
      key: 'managementExperienceDocument',
      label: 'Management experience (CV)',
      accept: '.pdf,.docx',
    },
    { key: 'businessPlanDocument', label: 'Business plan', accept: '.pdf,.docx' },
    {
      key: 'financialProjectionsDocument',
      label: 'Financial projections',
      accept: '.pdf,.docx,.xlsx',
    },
    { key: 'executionTimelineDocument', label: 'Execution timeline', accept: '.pdf,.docx' },
  ],
  musharakah: [
    { key: 'businessPlanDocument', label: 'Business plan', accept: '.pdf,.docx' },
    {
      key: 'financialProjectionsDocument',
      label: 'Financial projections',
      accept: '.pdf,.docx,.xlsx',
    },
  ],
};

export const musharakahAnswersSchema = z.object({
  businessProfileSummary: z.string().trim().min(5, 'Provide business profile summary').max(2000),
  businessActivity: z.string().trim().min(3, 'Describe primary business activity').max(1000),
  partnershipPurpose: z.string().trim().min(3, 'Describe partnership purpose').max(2000),
  totalProjectCostKobo: z.coerce
    .number()
    .int()
    .positive('Total project cost must be greater than 0'),
  applicantCapitalContributionKobo: z.coerce
    .number()
    .int()
    .nonnegative('Applicant contribution cannot be negative'),
  fundingRequestedKobo: z.coerce
    .number()
    .int()
    .positive('Funding requested must be greater than 0'),
  useOfFundsBreakdown: z
    .string()
    .trim()
    .min(5, 'Provide breakdown of how funds will be used')
    .max(3000),
  businessPerformanceSummary: z
    .string()
    .trim()
    .min(5, 'Provide existing business performance summary')
    .max(2000),
  businessPlanDocument: documentRef('Upload your business plan'),
  financialProjectionsDocument: documentRef('Upload your financial projections'),
  supportingNotes: z.string().trim().max(2000).optional().default(''),
});

export const mudarabahAnswersSchema = z.object({
  businessProfileSummary: z.string().trim().min(5, 'Provide business profile summary').max(2000),
  businessActivity: z.string().trim().min(3, 'Describe primary business activity').max(1000),
  applicantManagesBusinessConfirmed: z.literal(true, {
    error: 'Confirm that the applicant will manage the business or investment (Mudarib role).',
  }),
  financingPurpose: z.string().trim().min(3, 'Describe financing purpose').max(2000),
  capitalRequiredKobo: z.coerce.number().int().positive('Capital required must be greater than 0'),
  managementExperienceDocument: documentRef('Upload the management experience CV'),
  existingPerformanceSummary: z.string().trim().max(2000).optional().default(''),
  businessPlanDocument: documentRef('Upload your business plan'),
  financialProjectionsDocument: documentRef('Upload your financial projections'),
  executionTimelineDocument: documentRef('Upload your execution timeline'),
  supportingNotes: z.string().trim().max(2000).optional().default(''),
});

export function computeMurabahaEstimatedCost(quantity: number, unitPriceKobo: number): number {
  if (!Number.isFinite(quantity) || !Number.isFinite(unitPriceKobo)) return 0;
  return Math.max(0, Math.round(quantity * unitPriceKobo));
}

export function productMetaOf(key: FundingProductKey) {
  return FUNDING_PRODUCTS.find((p) => p.key === key)!;
}

export function requestedAmountForProduct(
  productKey: FundingProductKey,
  answers: Record<string, unknown>,
): number {
  switch (productKey) {
    case 'murabaha':
    case 'micro_murabaha':
      return computeMurabahaEstimatedCost(
        Number(answers.quantity ?? 0),
        Number(answers.unitPriceKobo ?? 0),
      );
    case 'ijarah':
    case 'istisna':
    case 'salam':
      return Math.max(0, Math.round(Number(answers.estimatedCostKobo ?? 0)));
    case 'qard_hasan':
      return Math.max(0, Math.round(Number(answers.amountRequestedKobo ?? 0)));
    case 'musharakah':
      return Math.max(0, Math.round(Number(answers.fundingRequestedKobo ?? 0)));
    case 'mudarabah':
      return Math.max(0, Math.round(Number(answers.capitalRequiredKobo ?? 0)));
  }
}

export function validateProductAnswers(
  productKey: FundingProductKey,
  rawAnswers: Record<string, unknown>,
  config: FundingConfig = DEFAULT_FUNDING_CONFIG,
):
  | { ok: true; data: Record<string, unknown>; estimatedCostKobo: number }
  | { ok: false; errors: string[] } {
  if (productKey === 'murabaha' || productKey === 'micro_murabaha') {
    const parsed = murabahaBaseSchema.safeParse(rawAnswers);
    if (!parsed.success) {
      return { ok: false, errors: parsed.error.issues.map((i) => i.message) };
    }
    const d = parsed.data;
    const isSimplified = productKey === 'micro_murabaha' && config.microMurabahaSimplified;
    if (!isSimplified && d.specifications.trim().length < 2) {
      return { ok: false, errors: ['Provide goods or asset specifications'] };
    }
    const estimated = computeMurabahaEstimatedCost(d.quantity, d.unitPriceKobo);
    if (estimated <= 0) {
      return {
        ok: false,
        errors: ['Estimated cost (quantity × unit price) must be greater than 0'],
      };
    }
    if (productKey === 'micro_murabaha' && estimated > config.microMurabahaMaxKobo) {
      const maxNaira = (config.microMurabahaMaxKobo / 100).toLocaleString('en-NG');
      return {
        ok: false,
        errors: [
          `Micro-Murabaha estimated cost exceeds the configured limit of ₦${maxNaira}. Choose standard Murabaha instead.`,
        ],
      };
    }
    return {
      ok: true,
      data: { ...d, estimatedCostKobo: estimated },
      estimatedCostKobo: estimated,
    };
  }

  if (productKey === 'ijarah') {
    const parsed = ijarahAnswersSchema.safeParse(rawAnswers);
    if (!parsed.success) {
      return { ok: false, errors: parsed.error.issues.map((i) => i.message) };
    }
    if (
      config.ijarahLeaseDurations.length > 0 &&
      !config.ijarahLeaseDurations.includes(parsed.data.leaseDurationMonths)
    ) {
      return {
        ok: false,
        errors: [
          `Lease duration must be one of the configured options: ${config.ijarahLeaseDurations.join(', ')} months`,
        ],
      };
    }
    return {
      ok: true,
      data: parsed.data,
      estimatedCostKobo: parsed.data.estimatedCostKobo,
    };
  }

  if (productKey === 'istisna') {
    const parsed = istisnaAnswersSchema.safeParse(rawAnswers);
    if (!parsed.success) {
      return { ok: false, errors: parsed.error.issues.map((i) => i.message) };
    }
    return {
      ok: true,
      data: parsed.data,
      estimatedCostKobo: parsed.data.estimatedCostKobo,
    };
  }

  if (productKey === 'qard_hasan') {
    const parsed = qardHasanAnswersSchema.safeParse(rawAnswers);
    if (!parsed.success) {
      return { ok: false, errors: parsed.error.issues.map((i) => i.message) };
    }
    return {
      ok: true,
      data: parsed.data,
      estimatedCostKobo: parsed.data.amountRequestedKobo,
    };
  }

  if (productKey === 'salam') {
    const parsed = salamAnswersSchema.safeParse(rawAnswers);
    if (!parsed.success) {
      return { ok: false, errors: parsed.error.issues.map((i) => i.message) };
    }
    return {
      ok: true,
      data: parsed.data,
      estimatedCostKobo: parsed.data.estimatedCostKobo,
    };
  }

  if (productKey === 'musharakah') {
    const parsed = musharakahAnswersSchema.safeParse(rawAnswers);
    if (!parsed.success) {
      return { ok: false, errors: parsed.error.issues.map((i) => i.message) };
    }
    if (parsed.data.fundingRequestedKobo > parsed.data.totalProjectCostKobo) {
      return {
        ok: false,
        errors: ['Funding requested cannot exceed the total project cost'],
      };
    }
    return {
      ok: true,
      data: parsed.data,
      estimatedCostKobo: parsed.data.fundingRequestedKobo,
    };
  }

  const parsed = mudarabahAnswersSchema.safeParse(rawAnswers);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => i.message) };
  }
  return {
    ok: true,
    data: parsed.data,
    estimatedCostKobo: parsed.data.capitalRequiredKobo,
  };
}
