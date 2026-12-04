import { z } from 'zod';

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
  supportingNotes: z.string().trim().max(2000).optional().default(''),
});

export const mudarabahAnswersSchema = z.object({
  businessProfileSummary: z.string().trim().min(5, 'Provide business profile summary').max(2000),
  businessActivity: z.string().trim().min(3, 'Describe primary business activity').max(1000),
  applicantManagesBusinessConfirmed: z.literal(true, {
    errorMap: () => ({
      message: 'Confirm that the applicant will manage the business or investment (Mudarib role).',
    }),
  }),
  financingPurpose: z.string().trim().min(3, 'Describe financing purpose').max(2000),
  capitalRequiredKobo: z.coerce.number().int().positive('Capital required must be greater than 0'),
  useOfFundsBreakdown: z
    .string()
    .trim()
    .min(5, 'Provide breakdown of how funds will be used')
    .max(3000),
  managementExperience: z.string().trim().min(5, 'Provide management team experience').max(2000),
  existingPerformanceSummary: z.string().trim().max(2000).optional().default(''),
  businessPlanSummary: z.string().trim().min(5, 'Provide business plan summary').max(3000),
  financialProjections: z.string().trim().min(5, 'Provide financial projections').max(3000),
  timeline: z.string().trim().min(3, 'Provide execution timeline').max(1500),
  keyAssumptions: z.string().trim().min(5, 'State key business & financial assumptions').max(2000),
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
