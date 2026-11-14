import { z } from 'zod';

const kobo = z.string().regex(/^\d{1,15}$/, 'Amount in kobo, digits only');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

/** A manual journal entry: a dated set of debit and credit lines that must balance. */
export const journalSchema = z
  .object({
    date,
    memo: z.string().trim().min(3).max(300),
    lines: z
      .array(
        z
          .object({
            accountId: z.string().uuid(),
            debit: kobo.optional(),
            credit: kobo.optional(),
            memo: z.string().trim().max(200).optional(),
          })
          .strict(),
      )
      .min(2)
      .max(100),
  })
  .strict();
