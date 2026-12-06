import { z } from 'zod';
import { lineSchema } from './sales.js';

const kobo = z.string().regex(/^\d{1,15}$/, 'Amount in kobo, digits only');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const text = (max: number) => z.string().trim().max(max);
const method = z.enum(['cash', 'bank_transfer', 'cheque', 'card', 'pos', 'mobile_money']);

export const billLineSchema = lineSchema.extend({ accountId: z.string().uuid() }).strict();

export const billSchema = z
  .object({
    contactId: z.string().uuid(),
    billDate: date,
    dueDate: date.optional(),
    supplierRef: text(100).min(1).optional(),
    branchId: z.string().uuid().optional(),
    projectId: z.string().uuid().nullable().optional(),
    notes: text(1000).optional(),
    lines: z.array(billLineSchema).min(1).max(200),
  })
  .strict();

export const payableAllocationsSchema = z
  .array(z.object({ billId: z.string().uuid(), amount: kobo }).strict())
  .max(100);

export const supplierPaymentSchema = z
  .object({
    contactId: z.string().uuid(),
    paymentDate: date,
    method,
    // a method from the business's own list; its kind replaces `method`
    paymentMethodId: z.string().uuid().optional(),
    amount: kobo,
    reference: text(120).optional(),
    notes: text(500).optional(),
    branchId: z.string().uuid().optional(),

    bankAccountId: z.string().uuid().optional(),

    allocations: payableAllocationsSchema.optional(),

    expenseAccountId: z.string().uuid().optional(),
  })
  .strict()
  .refine((v) => !v.expenseAccountId || !v.allocations?.length, {
    message: 'A payment for an expense cannot also settle bills',
    path: ['expenseAccountId'],
  });

export const applySupplierCreditSchema = z
  .object({ allocations: payableAllocationsSchema.min(1) })
  .strict();

export const supplierCreditNoteSchema = z
  .object({
    billId: z.string().uuid(),
    issueDate: date,
    reason: text(500).min(1),
    supplierRef: text(100).min(1).optional(),

    lines: z
      .array(billLineSchema.extend({ returned: z.boolean().optional() }).strict())
      .min(1)
      .max(200),
  })
  .strict();

export const requisitionSchema = z
  .object({
    title: text(200).min(3),
    purpose: text(1000).optional(),
    amount: kobo,
    payeeContactId: z.string().uuid().optional(),
    neededBy: date.optional(),
    branchId: z.string().uuid().optional(),
    projectId: z.string().uuid().nullable().optional(),

    requestedForId: z.string().uuid().optional(),
  })
  .strict();
export const updateRequisitionSchema = requisitionSchema.partial().strict();

export const payRequisitionSchema = z
  .object({
    accountId: z.string().uuid(),
    method,
    paidDate: date,
    bankAccountId: z.string().uuid().optional(),
  })
  .strict();
