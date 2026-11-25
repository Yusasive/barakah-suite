import { z } from 'zod';

const kobo = z.string().regex(/^\d{1,15}$/, 'Amount in kobo, digits only');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const method = z.enum(['cash', 'bank_transfer', 'cheque', 'card', 'pos', 'mobile_money']);

/**
 * An expense claim: a cost the business incurred, with the person's account of what it was for. `paidBy` says who laid out the
 * money: the company (posted when approved) or the employee (approved, then reimbursed, and posted when reimbursed).
 */
export const expenseSchema = z
  .object({
    categoryId: z.string().uuid(),
    amount: kobo,
    expenseDate: date,
    description: z.string().trim().min(3).max(500),
    merchant: z.string().trim().max(200).optional(),
    paidBy: z.enum(['company', 'employee']),
    method,
    bankAccountId: z.string().uuid().optional(),
    branchId: z.string().uuid().optional(),
    projectId: z.string().uuid().nullable().optional(),
  })
  .strict();

/** How an approved claim is paid back to the employee who laid out the money. */
export const reimburseExpenseSchema = z
  .object({ method, paidDate: date, bankAccountId: z.string().uuid().optional() })
  .strict();
