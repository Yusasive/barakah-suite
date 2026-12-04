import { z } from 'zod';

const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const kobo = z
  .union([
    z.string().regex(/^\d+$/, 'Amount must be non-negative integer kobo'),
    z.number().int().nonnegative(),
    z.bigint().nonnegative(),
  ])
  .transform((v) => BigInt(v));

export const DEPRECIATION_METHODS = ['straight_line', 'reducing_balance'] as const;
export const ASSET_STATUSES = ['active', 'under_maintenance', 'disposed', 'written_off'] as const;

export const assetCategorySchema = z.object({
  code: z.string().trim().max(30).optional().nullable(),
  name: z.string().trim().min(2).max(120),
  depreciationMethod: z.enum(DEPRECIATION_METHODS).optional(),
  usefulLifeMonths: z.number().int().min(1).max(600),
  residualValueBps: z.number().int().min(0).max(9999).optional(),
  assetAccountId: uuid.optional().nullable(),
  accumDepAccountId: uuid.optional().nullable(),
  depExpenseAccountId: uuid.optional().nullable(),
});

export const updateAssetCategorySchema = assetCategorySchema.partial().extend({
  isActive: z.boolean().optional(),
});

/**
 * Asset Tag Code: the code printed on the physical label (e.g. LAP-0042). Kept exactly as written: letters keep their case,
 * hyphens stay, and it is always text so leading zeros are never lost. Letters, digits, and - _ . / or single spaces between
 * them, up to 60 characters. Unique within the company (ignoring case), across every branch.
 */
export const ASSET_TAG_MAX = 60;
const TAG_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._/-]| (?! ))*$/;
const TAG_MESSAGE = 'Use letters, digits and - _ . / (no leading or trailing symbols)';

/** The reason a tag code cannot be used, or null if it can. Shared by the form, the API and the importer. */
export function assetTagProblem(raw: string): string | null {
  const v = raw.trim();
  if (!v) return 'Enter a tag code';
  if (v.length > ASSET_TAG_MAX) return `Tag code must be at most ${ASSET_TAG_MAX} characters`;
  if (!TAG_PATTERN.test(v) || /[ ._/-]$/.test(v)) return TAG_MESSAGE;
  return null;
}

export const assetTagCode = z
  .string()
  .trim()
  .superRefine((v, ctx) => {
    const p = assetTagProblem(v);
    if (p) ctx.addIssue({ code: z.ZodIssueCode.custom, message: p });
  });

export const assetImportSchema = z
  .object({ csv: z.string().min(1).max(1_000_000), commit: z.boolean() })
  .strict();

export const fixedAssetSchema = z.object({
  code: z.string().trim().min(2).max(60),
  /** Optional at registration: an item can be labelled later from its record. */
  tagCode: assetTagCode.optional().nullable(),
  name: z.string().trim().min(2).max(200),
  categoryId: uuid,
  purchaseDate: date,
  capitalisationDate: date.optional(),
  purchaseCost: kobo.refine((v) => v > 0n, 'Purchase cost must be greater than zero'),
  residualValue: kobo.optional(),
  usefulLifeMonths: z.number().int().min(1).max(600).optional(),
  depreciationMethod: z.enum(DEPRECIATION_METHODS).optional(),
  supplierId: uuid.optional().nullable(),
  billId: uuid.optional().nullable(),
  branchId: uuid.optional().nullable(),
  location: z.string().trim().max(200).optional().nullable(),
  custodianId: uuid.optional().nullable(),
  serialNumber: z.string().trim().max(120).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  /** When capitalising manually (not via an already-posted supplier bill), post DR Fixed Asset / CR contraAccountId (defaults to Bank 1110). */
  postCapitalisation: z.boolean().optional(),
  contraAccountId: uuid.optional().nullable(),
});

export const updateFixedAssetSchema = z.object({
  name: z.string().trim().min(2).max(200).optional(),
  /** Set to tag an item already in the register, or to correct a tag; null removes it. */
  tagCode: assetTagCode.optional().nullable(),
  location: z.string().trim().max(200).optional().nullable(),
  custodianId: uuid.optional().nullable(),
  serialNumber: z.string().trim().max(120).optional().nullable(),
  status: z.enum(['active', 'under_maintenance']).optional(),
  notes: z.string().trim().max(1000).optional().nullable(),
});

export const depreciationRunSchema = z.object({
  periodYear: z.number().int().min(2000).max(2100),
  periodMonth: z.number().int().min(1).max(12),
});

export const disposeAssetSchema = z.object({
  disposalDate: date,
  mode: z.enum(['disposed', 'written_off']),
  proceeds: kobo.optional(),
  proceedsAccountId: uuid.optional().nullable(),
  reason: z.string().trim().min(2).max(400),
});

export const transferAssetSchema = z.object({
  transferDate: date,
  toBranchId: uuid.optional().nullable(),
  toCustodianId: uuid.optional().nullable(),
  toLocation: z.string().trim().max(200).optional().nullable(),
  reason: z.string().trim().max(400).optional().nullable(),
});

export const maintenanceLogSchema = z.object({
  maintenanceDate: date,
  nextDueDate: date.optional().nullable(),
  description: z.string().trim().min(2).max(400),
  cost: kobo.optional(),
  capitalise: z.boolean().optional(),
  expenseAccountId: uuid.optional().nullable(),
  paymentAccountId: uuid.optional().nullable(),
});
