import { z } from 'zod';
import { LOCALES } from './locale.js';

const email = z.string().trim().toLowerCase().email().max(254);
const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9][0-9 \-]{6,18}[0-9]$/, 'Enter a valid phone number');
const name = z.string().trim().min(2).max(120);

export const registerSchema = z.object({
  businessName: name,
  ownerName: name,
  email,
  phone,
  password: z.string().min(1).max(200),
  planKey: z.string().trim().max(60).optional(),
  referralCode: z.string().trim().max(40).optional(),
  fiscalYearStartMonth: z.number().int().min(1).max(12).optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const googleCompleteSchema = z.object({
  ticket: z.string().min(20).max(4000),
  businessName: name,
  ownerName: name,
  phone,
  planKey: z.string().trim().max(60).optional(),
  referralCode: z.string().trim().max(40).optional(),
  fiscalYearStartMonth: z.number().int().min(1).max(12).optional(),
});
export type GoogleCompleteInput = z.infer<typeof googleCompleteSchema>;

export const loginSchema = z.object({ email, password: z.string().min(1).max(200) });
export const tokenSchema = z.object({ token: z.string().min(20).max(200) });
export const emailOnlySchema = z.object({ email });
export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password: z.string().min(1).max(200),
});
export const mfaVerifySchema = z
  .object({
    mfaToken: z.string().min(20).max(2000),
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/)
      .optional(),
    recoveryCode: z.string().trim().min(8).max(40).optional(),
  })
  .refine((v) => Boolean(v.code) !== Boolean(v.recoveryCode), 'Send either code or recoveryCode');
export const mfaConfirmSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});
export const mfaDisableSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),

  password: z.string().max(200).optional(),
});
export const switchTenantSchema = z.object({ tenantId: z.string().uuid() });
export const profileSchema = z.object({
  name: name.optional(),
  phone: phone.optional(),
  locale: z.enum(LOCALES).optional(),
});

export interface SessionTenant {
  id: string;
  name: string;
  role: string;
}
