import { z } from 'zod';

const kobo = z.string().regex(/^\d{1,15}$/, 'Amount in kobo, digits only');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const method = z.enum(['cash', 'bank_transfer', 'cheque', 'card', 'pos', 'mobile_money']);

export const expenseSchema = z
  .object({
    categoryId: z.string().uuid(),
    amount: kobo,
    expenseDate: date,
    description: z.string().trim().min(3).max(500),
    merchant: z.string().trim().max(200).optional(),
    paidBy: z.enum(['company', 'employee']),
    method,
    // a method from the business's own list; its kind replaces `method`
    paymentMethodId: z.string().uuid().optional(),
    bankAccountId: z.string().uuid().optional(),
    branchId: z.string().uuid().optional(),
    projectId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const reimburseExpenseSchema = z
  .object({ method, paidDate: date, bankAccountId: z.string().uuid().optional() })
  .strict();
