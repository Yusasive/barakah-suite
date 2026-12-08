import { z } from 'zod';

const uuid = z.string().uuid();
const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const koboSchema = z
  .union([
    z.string().regex(/^\d+$/, 'Amount must be non-negative integer kobo'),
    z.number().int().nonnegative(),
    z.bigint().nonnegative(),
  ])
  .transform((v) => BigInt(v));

export const COMPONENT_KINDS = ['earning', 'deduction'] as const;
export const COMPONENT_CALC_TYPES = ['fixed', 'percent', 'formula'] as const;
export const PAYROLL_RUN_TYPES = ['regular', 'thirteenth_month', 'bonus'] as const;
export const PAYROLL_RUN_STATUSES = [
  'draft',
  'calculated',
  'pending_approval',
  'approved',
  'posted',
  'paid',
  'rejected',
  'cancelled',
] as const;

export const salaryComponentSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(
      /^[A-Za-z][A-Za-z0-9_]*$/,
      'Code must start with a letter and use letters, digits, or _',
    ),
  name: z.string().trim().min(2).max(120),
  kind: z.enum(COMPONENT_KINDS),
  calcType: z.enum(COMPONENT_CALC_TYPES),
  defaultAmount: koboSchema.optional(),
  percentBps: z.number().int().min(0).max(100000).optional(),
  percentBase: z.enum(['basic', 'gross']).optional(),
  formula: z.string().trim().max(300).optional().nullable(),
  isTaxable: z.boolean().optional(),
  isPensionable: z.boolean().optional(),
});

export const updateSalaryComponentSchema = salaryComponentSchema.partial().extend({
  isActive: z.boolean().optional(),
});

export const salaryStructureLineSchema = z.object({
  componentId: uuid,
  amountOverride: koboSchema.optional().nullable(),
  percentBpsOverride: z.number().int().min(0).max(100000).optional().nullable(),
  formulaOverride: z.string().trim().max(300).optional().nullable(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});

export const salaryStructureSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).optional().nullable(),
  lines: z.array(salaryStructureLineSchema).min(1),
});

export const updateSalaryStructureSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(400).optional().nullable(),
  isActive: z.boolean().optional(),
  lines: z.array(salaryStructureLineSchema).min(1).optional(),
});

export const salaryAssignmentSchema = z.object({
  employeeId: uuid,
  structureId: uuid,
  baseSalary: koboSchema.refine((v) => v > 0n, 'Base salary must be greater than zero'),
  effectiveFrom: isoDateSchema,
  effectiveTo: isoDateSchema.optional().nullable(),
});

export const payeBandSchema = z.object({
  widthAnnualKobo: koboSchema.nullable(),

  rateBps: z.number().int().min(0).max(10000),
});

export const statutoryTableSchema = z.object({
  name: z.string().trim().min(2).max(120),
  effectiveFrom: isoDateSchema,
  isVerified: z.boolean().optional(),
  payeBands: z.array(payeBandSchema).min(1),
  craFixedKobo: koboSchema.optional(),
  craMinPctBps: z.number().int().min(0).max(10000).optional(),
  craGrossPctBps: z.number().int().min(0).max(10000).optional(),
  minTaxBps: z.number().int().min(0).max(10000).optional(),
  pensionEmployeeBps: z.number().int().min(0).max(5000).optional(),
  pensionEmployerBps: z.number().int().min(0).max(5000).optional(),
  nhfEmployeeBps: z.number().int().min(0).max(5000).optional(),
  nhfEnabled: z.boolean().optional(),
  notes: z.string().trim().max(500).optional().nullable(),
  /** where the figures come from: the law and sections, so they can be checked */
  source: z.string().trim().max(2000).optional().nullable(),
  rentReliefBps: z.number().int().min(0).max(10000).optional(),
  rentReliefCapKobo: koboSchema.optional(),
  exemptMonthlyKobo: koboSchema.optional(),
});

export const statutoryActiveSchema = z.object({ active: z.boolean() }).strict();

/** The annual rent an employee has declared, for the Nigeria Tax Act 2025 rent relief. Null clears it. */
export const employeeRentSchema = z.object({ annualRentKobo: koboSchema.nullable() }).strict();

export const createPayrollRunSchema = z.object({
  runType: z.enum(PAYROLL_RUN_TYPES).optional(),
  periodYear: z.number().int().min(2000).max(2100),
  periodMonth: z.number().int().min(1).max(12),
  branchId: uuid.optional().nullable(),
  departmentId: uuid.optional().nullable(),
  projectId: uuid.optional().nullable(),
  employeeIds: z.array(uuid).optional(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const payrollAdjustmentSchema = z.object({
  employeeId: uuid,
  kind: z.enum(COMPONENT_KINDS),
  label: z.string().trim().min(2).max(120),
  amount: koboSchema.refine((v) => v > 0n, 'Adjustment amount must be greater than zero'),
  isTaxable: z.boolean().optional(),
  reason: z.string().trim().max(300).optional().nullable(),
});

export const payrollDecisionSchema = z.object({
  comment: z.string().trim().max(500).optional(),
});

export const payPayrollRunSchema = z.object({
  paymentAccountId: uuid.optional(),
  paymentDate: isoDateSchema.optional(),
  reference: z.string().trim().max(120).optional(),
});
