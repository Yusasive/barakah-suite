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

/** Single unified status list used in forms, filters, API, and database (PRJ-001). */
export const PROJECT_STATUSES = [
  'planning',
  'active',
  'on_hold',
  'completed',
  'cancelled',
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const TASK_STATUSES = ['todo', 'in_progress', 'done'] as const;

export const projectSchema = z.object({
  code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(200),
  clientId: uuid.optional().nullable(),
  managerId: uuid.optional().nullable(),
  branchId: uuid.optional().nullable(),
  startDate: date,
  endDate: date.optional().nullable(),
  budget: kobo.refine((v) => v > 0n, 'Project budget must be greater than zero'),
  status: z.enum(PROJECT_STATUSES).optional(),
  description: z.string().trim().max(1000).optional().nullable(),
});

export const updateProjectSchema = projectSchema.partial();

export const projectBudgetLineSchema = z.object({
  category: z.string().trim().min(2).max(100),
  accountId: uuid.optional().nullable(),
  budgetAmount: kobo.refine((v) => v > 0n, 'Budget line amount must be greater than zero'),
  notes: z.string().trim().max(300).optional().nullable(),
});

export const projectTaskSchema = z.object({
  title: z.string().trim().min(2).max(200),
  isMilestone: z.boolean().optional(),
  ownerId: uuid.optional().nullable(),
  dueDate: date.optional().nullable(),
  status: z.enum(TASK_STATUSES).optional(),
});

export const updateProjectTaskSchema = projectTaskSchema.partial();

export const projectTimesheetSchema = z.object({
  employeeId: uuid.optional().nullable(),
  workDate: date,
  /** Hours worked in hundredths (e.g. 750 = 7.50 hours). */
  hoursHundredths: z.number().int().min(1).max(2400),
  hourlyRate: kobo.optional(),
  category: z.string().trim().min(2).max(100).optional(),
  notes: z.string().trim().max(400).optional().nullable(),
});

export const linkProjectDocumentSchema = z.object({
  docType: z.enum(['invoice', 'bill', 'expense', 'requisition', 'payroll_run']),
  docId: uuid,
});

export const budgetCeilingSchema = z.object({
  ceiling: kobo.refine((v) => v > 0n, 'Budget ceiling must be greater than zero'),
});
