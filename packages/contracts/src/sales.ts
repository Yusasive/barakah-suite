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

    category: z.string().trim().max(60).nullable().optional(),

    contactType: z.enum(['person', 'company']).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    ownerId: z.string().uuid().nullable().optional(),
    isCustomer: z.boolean().optional(),
    isSupplier: z.boolean().optional(),
    creditLimit: kobo.nullable().optional(),
    paymentTermsDays: z.number().int().min(0).max(365).optional(),

    force: z.boolean().optional(),
  })
  .strict();
export const updateContactSchema = contactSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .strict();

export const contactLocationSchema = z
  .object({
    label: text(120).min(1),
    address: optText(400),
    phone: optText(40),
    contactPerson: optText(120),
  })
  .strict();
export const updateContactLocationSchema = contactLocationSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .strict();

export const itemSchema = z
  .object({
    name: text(200).min(2),
    description: optText(300),
    sku: optText(60),

    unit: optText(30),
    unitPrice: kobo,

    costPrice: kobo.nullable().optional(),
    taxRateBp: z.number().int().min(0).max(10_000).optional(),

    trackStock: z.boolean().optional(),
  })
  .strict();

export const stockAdjustmentSchema = z
  .object({
    quantity: z
      .string()
      .regex(
        /^-?\d{1,9}(\.\d{1,3})?$/,
        'A number with up to three decimal places, minus to remove',
      ),
    reason: text(300).min(3),
    date,

    accountId: z.string().uuid().optional(),
  })
  .strict();
export const updateItemSchema = itemSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .strict();

export const lineSchema = z
  .object({
    description: text(300).min(1),
    quantity: z.string().regex(/^\d{1,9}(\.\d{1,3})?$/, 'Up to three decimal places'),
    unitPrice: kobo,
    discountBp: z.number().int().min(0).max(10_000).optional(),
    taxRateBp: z.number().int().min(0).max(10_000).optional(),

    itemId: z.string().uuid().optional(),

    uomId: z.string().uuid().optional(),

    revenueAccountId: z.string().uuid().optional(),
  })
  .strict();

export const invoiceSchema = z
  .object({
    contactId: z.string().uuid(),
    issueDate: date,
    dueDate: date.optional(),
    branchId: z.string().uuid().optional(),
    projectId: z.string().uuid().nullable().optional(),

    salesPersonId: z.string().uuid().nullable().optional(),

    locationId: z.string().uuid().nullable().optional(),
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
    // a method from the business's own list; its kind replaces `method`
    paymentMethodId: z.string().uuid().optional(),
    amount: kobo,
    reference: optText(120),
    notes: optText(500),
    branchId: z.string().uuid().optional(),

    bankAccountId: z.string().uuid().optional(),

    salesPersonId: z.string().uuid().optional(),

    allocations: allocationsSchema.optional(),
  })
  .strict();

export const applyCreditSchema = z.object({ allocations: allocationsSchema.min(1) }).strict();

export const creditNoteSchema = z
  .object({
    invoiceId: z.string().uuid(),
    issueDate: date,
    reason: text(500).min(1),

    lines: z
      .array(lineSchema.extend({ returned: z.boolean().optional() }).strict())
      .min(1)
      .max(200),
  })
  .strict();

export const cancelSchema = z.object({ reason: text(500).min(3) }).strict();

export const quickSaleSchema = z
  .object({
    contactId: z.string().uuid().optional(),
    lines: z.array(lineSchema).min(1).max(100),
    method: z.enum(['cash', 'bank_transfer', 'cheque', 'card', 'pos', 'mobile_money']),
    // a method from the business's own list; its kind replaces `method`
    paymentMethodId: z.string().uuid().optional(),

    amountTendered: kobo.optional(),

    salesPersonId: z.string().uuid().optional(),
    reference: optText(120),
    branchId: z.string().uuid().optional(),
    bankAccountId: z.string().uuid().optional(),
  })
  .strict();

const qty = z.string().regex(/^\d{1,9}(\.\d{1,3})?$/, 'Up to three decimal places');
const waybillLine = z
  .object({
    invoiceLineNo: z.number().int().min(1).optional(),
    description: text(300).min(1),
    quantity: qty,
  })
  .strict();

export const waybillSchema = z
  .object({
    invoiceId: z.string().uuid().optional(),
    contactId: z.string().uuid().optional(),
    branchId: z.string().uuid().optional(),

    locationId: z.string().uuid().optional(),
    deliveryAddress: optText(400),
    vehicle: optText(60),
    driver: optText(120),
    driverPhone: optText(40),
    notes: optText(500),
    lines: z.array(waybillLine).min(1).max(100),
  })
  .strict()
  .refine((v) => v.invoiceId || v.contactId, {
    message: 'Name an invoice or a customer',
    path: ['invoiceId'],
  });

export const packSchema = z
  .object({
    vehicle: optText(60),
    driver: optText(120),
    driverPhone: optText(40),
    notes: optText(500),
  })
  .strict();

export const dispatchSchema = z
  .object({
    dispatchDate: date.optional(),
    vehicle: optText(60),
    driver: optText(120),
    driverPhone: optText(40),
  })
  .strict();

/** What the receiver fills in after scanning the waybill's QR code: no date, it is recorded as now. */
export const scanDeliverSchema = z
  .object({
    receiverName: text(120).min(2),
    receiverPhone: optText(40),
    lines: z
      .array(z.object({ lineNo: z.number().int().min(1), delivered: qty }).strict())
      .min(1)
      .max(100),
  })
  .strict();

export const deliverSchema = z
  .object({
    receiverName: text(120).min(2),
    receiverPhone: optText(40),
    receivedAt: z.string().datetime().optional(),
    lines: z
      .array(z.object({ lineNo: z.number().int().min(1), delivered: qty }).strict())
      .min(1)
      .max(100),
  })
  .strict();

/** The built-in kinds a business's own payment methods work like: the kind decides where the money is posted. */
export const PAYMENT_KINDS = [
  'cash',
  'bank_transfer',
  'cheque',
  'card',
  'pos',
  'mobile_money',
] as const;
export const paymentMethodSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    kind: z.enum(PAYMENT_KINDS),
    description: z.string().trim().max(200).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();
export const updatePaymentMethodSchema = paymentMethodSchema.partial().strict();
