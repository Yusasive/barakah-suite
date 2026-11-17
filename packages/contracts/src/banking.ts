import { z } from 'zod';

const kobo = z.string().regex(/^\d{1,15}$/, 'Amount in kobo, digits only');
const signedKobo = z
  .string()
  .regex(/^-?\d{1,15}$/, 'Amount in kobo, digits only, negative for money out');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const text = (max: number) => z.string().trim().max(max);

export const bankAccountSchema = z
  .object({
    name: text(100).min(2),
    bankName: text(100).optional(),
    accountNumber: z
      .string()
      .regex(/^[0-9]{6,20}$/, 'Digits only')
      .optional(),
    /** The bank, from the bank list. With a 10-digit account number it is checked with the bank before the account is saved. */
    bankCode: z
      .string()
      .regex(/^[0-9]{2,6}$/)
      .optional(),
    /** An existing bank account in the chart. Omit and one is created. */
    ledgerAccountId: z.string().uuid().optional(),
    /** What is already in the account when it is added to the books, in kobo. Posted against the owner's capital. */
    openingBalance: kobo.optional(),
    /** The day that balance is true. Defaults to today. */
    openingDate: date.optional(),
  })
  .strict()
  .refine((v) => !v.bankCode || /^[0-9]{10}$/.test(v.accountNumber ?? ''), {
    message: 'A bank account number is 10 digits',
    path: ['accountNumber'],
  });

/** Asks a bank whose account a number is, before it is saved. */
export const verifyBankAccountSchema = z
  .object({
    bankCode: z.string().regex(/^[0-9]{2,6}$/),
    accountNumber: z.string().regex(/^[0-9]{10}$/, 'A bank account number is 10 digits'),
  })
  .strict();
export const updateBankAccountSchema = z
  .object({
    name: text(100).min(2).optional(),
    bankName: text(100).nullable().optional(),
    accountNumber: z
      .string()
      .regex(/^[0-9]{6,20}$/)
      .nullable()
      .optional(),
    isActive: z.boolean().optional(),
    /** The bank, from the bank list. With a 10-digit account number it is checked with the bank before it is saved. */
    bankCode: z
      .string()
      .regex(/^[0-9]{2,6}$/)
      .optional(),
  })
  .strict()
  .refine((v) => !v.bankCode || /^[0-9]{10}$/.test(v.accountNumber ?? ''), {
    message: 'A bank account number is 10 digits',
    path: ['accountNumber'],
  });

const importRow = z
  .object({
    date,
    description: text(300).min(1),
    reference: text(120).optional(),
    amount: signedKobo.refine((v) => BigInt(v) !== 0n, 'Not zero'),
    balance: signedKobo.optional(),
  })
  .strict();
/** A statement is sent as the bank's CSV text, or as rows already read by the app. Exactly one. */
export const importStatementSchema = z
  .object({
    csv: z.string().min(1).max(900_000).optional(),
    rows: z.array(importRow).min(1).max(5000).optional(),
    dateOrder: z.enum(['dmy', 'mdy']).optional(),
    fileName: text(200).optional(),
  })
  .strict()
  .refine((v) => (v.csv === undefined) !== (v.rows === undefined), {
    message: 'Send either csv or rows, not both',
    path: ['csv'],
  });

export const matchSchema = z.object({ journalLineId: z.string().uuid() }).strict();
/** Book a statement line that the books do not have yet (a bank charge, interest) against an account. */
export const bookLineSchema = z
  .object({ accountId: z.string().uuid(), memo: text(200).optional() })
  .strict();

export const reconciliationSchema = z
  .object({ asOf: date, statementBalance: signedKobo, note: text(300).optional() })
  .strict();
export const updateReconciliationSchema = reconciliationSchema.partial().strict();

export const transferSchema = z
  .object({
    fromAccountId: z.string().uuid(),
    toAccountId: z.string().uuid(),
    amount: kobo,
    date,
    reference: text(120).optional(),
  })
  .strict();

export const bookQuerySchema = z
  .object({
    from: date.optional(),
    to: date.optional(),
    format: z.enum(['json', 'xlsx', 'pdf']).optional(),
  })
  .strict();
