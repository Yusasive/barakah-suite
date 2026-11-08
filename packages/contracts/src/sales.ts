import { z } from 'zod';

const kobo = z.string().regex(/^\d{1,15}$/, 'Amount in kobo, digits only');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const text = (max: number) => z.string().trim().max(max);
const optText = (max: number) => text(max).optional();

export const contactSchema = z
  .object({
    name: text(200).min(2),
    contactPerson: optText(120),
    email: z.string().trim().toLowerCase().email().max(254).optional(),
    phone: optText(40),
    address: optText(400),
    taxId: optText(60),
    isCustomer: z.boolean().optional(),
    isSupplier: z.boolean().optional(),
    creditLimit: kobo.nullable().optional(),
    paymentTermsDays: z.number().int().min(0).max(365).optional(),
    /** Proceed even though a similar contact exists (ACC-024). */
    force: z.boolean().optional(),
  })
  .strict();
export const updateContactSchema = contactSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .strict();

/** Quantity is a decimal string with up to three places, so no floating point reaches the money maths. */
export const lineSchema = z
  .object({
    description: text(300).min(1),
    quantity: z.string().regex(/^\d{1,9}(\.\d{1,3})?$/, 'Up to three decimal places'),
    unitPrice: kobo,
    discountBp: z.number().int().min(0).max(10_000).optional(),
    taxRateBp: z.number().int().min(0).max(10_000).optional(),
  })
  .strict();

export const invoiceSchema = z
  .object({
    contactId: z.string().uuid(),
    issueDate: date,
    dueDate: date.optional(),
    branchId: z.string().uuid().optional(),
    notes: optText(1000),
    lines: z.array(lineSchema).min(1).max(200),
  })
  .strict();

export const allocationsSchema = z
  .array(z.object({ invoiceId: z.string().uuid(), amount: kobo }).strict())
  .max(100);

export const receiptSchema = z
  .object({
    contactId: z.string().uuid(),
    receivedDate: date,
    method: z.enum(['cash', 'bank_transfer', 'cheque', 'card', 'pos', 'mobile_money']),
    amount: kobo,
    reference: optText(120),
    notes: optText(500),
    branchId: z.string().uuid().optional(),
    /** Omit to pay the oldest invoices first. */
    allocations: allocationsSchema.optional(),
  })
  .strict();

export const applyCreditSchema = z.object({ allocations: allocationsSchema.min(1) }).strict();

export const creditNoteSchema = z
  .object({
    invoiceId: z.string().uuid(),
    issueDate: date,
    reason: text(500).min(1),
    lines: z.array(lineSchema).min(1).max(200),
  })
  .strict();

export const cancelSchema = z.object({ reason: text(500).min(3) }).strict();
