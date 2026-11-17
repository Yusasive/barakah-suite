import { z } from 'zod';

export const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'income', 'expense'] as const;
export const accountCode = z
  .string()
  .trim()
  .regex(/^[0-9A-Za-z.-]{2,12}$/, 'Use 2 to 12 letters, digits, dots or dashes');

/** A new account. A group (heading) holds other accounts and is never posted to; everything else is posted to. */
export const accountSchema = z
  .object({
    code: accountCode,
    name: z.string().trim().min(2).max(120),
    type: z.enum(ACCOUNT_TYPES),
    parentId: z.string().uuid().nullable().optional(),
    isGroup: z.boolean().optional(),
  })
  .strict();

/** Changing an account. The type never changes: reports depend on it. */
export const updateAccountSchema = z
  .object({
    code: accountCode.optional(),
    name: z.string().trim().min(2).max(120).optional(),
    parentId: z.string().uuid().nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');

export const importAccountsSchema = z
  .object({ csv: z.string().min(1).max(400_000), commit: z.boolean() })
  .strict();
