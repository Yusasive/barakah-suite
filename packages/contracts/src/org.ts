import { z } from 'zod';
import { isValidGrant } from './permissions.js';

const name = z.string().trim().min(2).max(80);
const grant = z.string().refine(isValidGrant, 'Not a valid permission');
const email = z.string().trim().toLowerCase().email().max(254);
const branchIds = z.array(z.string().uuid()).max(100).nullable().optional();

export const createRoleSchema = z
  .object({
    name,
    description: z.string().trim().max(300).optional(),
    permissions: z.array(grant).max(400).optional(),
    copyFromRoleId: z.string().uuid().optional(),
  })
  .refine((v) => v.permissions !== undefined || v.copyFromRoleId !== undefined, {
    message: 'Pick permissions or a role to copy',
    path: ['permissions'],
  });

export const updateRoleSchema = z
  .object({
    name: name.optional(),
    description: z.string().trim().max(300).nullable().optional(),
    permissions: z.array(grant).max(400).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');

export const updateMemberSchema = z
  .object({ roleId: z.string().uuid().optional(), branchIds })
  .refine((v) => v.roleId !== undefined || v.branchIds !== undefined, 'Nothing to change');

export const inviteSchema = z.object({ email, roleId: z.string().uuid(), branchIds });

export const acceptInvitationSchema = z.object({
  token: z.string().min(40).max(200),
  name: name.optional(),
  password: z.string().min(1).max(200),
});

const branchDetails = {
  /** Printed on documents from this branch in place of the company's address. */
  address: z.string().trim().max(300).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.string().trim().toLowerCase().email().max(254).nullable().optional(),
  /** The bank account customers of this branch pay into, shown on its invoices. */
  bankAccountId: z.string().uuid().nullable().optional(),
  /** Its own invoice numbers, e.g. IKJ gives IKJ-00001. Blank shares the company's numbering. */
  invoicePrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9-]{0,9}$/, 'Use up to 10 letters, numbers or dashes')
    .nullable()
    .optional(),
};
export const branchSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_-]{2,12}$/, 'Use 2 to 12 letters or numbers'),
  name,
  ...branchDetails,
});
export const updateBranchSchema = z
  .object({ name: name.optional(), isActive: z.boolean().optional(), ...branchDetails })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');

const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9][0-9 \-]{6,18}[0-9]$/, 'Enter a valid phone number');
export const companyProfileSchema = z
  .object({
    name: name.optional(),
    category: z.string().trim().max(80).nullable().optional(),
    address: z.string().trim().max(300).nullable().optional(),
    state: z.string().trim().max(60).nullable().optional(),
    phone: phone.nullable().optional(),
    email: email.nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');

export const DOCUMENT_TEMPLATES = ['classic', 'modern', 'minimal'] as const;
export type DocumentTemplate = (typeof DOCUMENT_TEMPLATES)[number];
/** How the company's printed documents look. Only a paying company may change these; others print with the defaults. */
export const documentSettingsSchema = z
  .object({
    template: z.enum(DOCUMENT_TEMPLATES).optional(),
    /** Terms and conditions printed at the foot of every invoice. */
    terms: z.string().trim().max(2000).nullable().optional(),
    /** Payment details (account numbers, instructions) printed on every invoice. Blank uses the default bank account. */
    paymentDetails: z.string().trim().max(1000).nullable().optional(),
    /** Two signature spaces on invoices: the sales person and the receiver. */
    showSignatures: z.boolean().optional(),
    /** "Created with Barakah Suite" at the foot of each page. */
    showBranding: z.boolean().optional(),
    /** A QR code on invoices and receipts that carries the document's key facts. */
    showQrCode: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');

export const companySettingsSchema = z
  .object({
    negativeStockPolicy: z.enum(['block', 'warn', 'allow']).optional(),
    accountingMethod: z.enum(['accrual', 'cash']).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');
