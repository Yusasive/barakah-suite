import { z } from 'zod';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const kobo = z.string().regex(/^\d{1,15}$/, 'Amount in kobo, digits only');
const text = (max: number) => z.string().trim().max(max);
const optText = (max: number) => text(max).optional();

export const LEAD_STAGES = ['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];
export const ACTIVITY_KINDS = ['call', 'meeting', 'task'] as const;

export const leadSchema = z
  .object({
    title: text(200).min(2),
    /** An existing contact, or leave blank and give the prospect's details instead. */
    contactId: z.string().uuid().nullable().optional(),
    prospectName: optText(200),
    prospectPhone: optText(40),
    prospectEmail: z.string().trim().toLowerCase().email().max(254).optional(),
    sourceId: z.string().uuid().nullable().optional(),
    stage: z.enum(LEAD_STAGES).optional(),
    expectedValue: kobo.optional(),
    expectedCloseDate: date.nullable().optional(),
    ownerId: z.string().uuid().nullable().optional(),
    notes: optText(2000),
  })
  .strict();

export const updateLeadSchema = leadSchema.omit({ stage: true }).partial().strict();

export const leadStageSchema = z
  .object({
    stage: z.enum(LEAD_STAGES),
    lostReason: optText(300),
  })
  .strict();

export const convertLeadSchema = z
  .object({
    /** Also write a draft invoice for the expected value. Default yes. */
    createInvoice: z.boolean().optional(),
    description: optText(300),
    /** Optional VAT rate in basis points for the drafted invoice line (e.g. 750 = 7.5%, 0 = VAT-exempt/inclusive). Defaults to 0. */
    taxRateBp: z.number().int().min(0).max(10_000).optional(),
  })
  .strict();

export const leadSourceSchema = z.object({ name: text(60).min(2) }).strict();
export const updateLeadSourceSchema = z
  .object({ name: text(60).min(2).optional(), isActive: z.boolean().optional() })
  .strict();

export const activitySchema = z
  .object({
    kind: z.enum(ACTIVITY_KINDS),
    subject: text(200).min(2),
    dueAt: z.string().datetime({ offset: true }),
    leadId: z.string().uuid().nullable().optional(),
    contactId: z.string().uuid().nullable().optional(),
    ownerId: z.string().uuid().nullable().optional(),
    notes: optText(1000),
  })
  .strict();

export const crmImportSchema = z
  .object({ csv: z.string().min(1).max(2_000_000), commit: z.boolean() })
  .strict();
