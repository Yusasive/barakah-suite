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
    /** Customer or supplier category, such as Retail, Wholesale, Corporate, Distributor. */
    category: z.string().trim().max(60).nullable().optional(),
    /** CRM: a person or a company. */
    contactType: z.enum(['person', 'company']).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    ownerId: z.string().uuid().nullable().optional(),
    isCustomer: z.boolean().optional(),
    isSupplier: z.boolean().optional(),
    creditLimit: kobo.nullable().optional(),
    paymentTermsDays: z.number().int().min(0).max(365).optional(),
    /** Proceed even though a similar contact exists (ACC-024). */
    force: z.boolean().optional(),
  })
  .strict();
export const updateContactSchema = contactSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .strict();

/** One site of a customer or supplier with many: an address documents can be sent to without a separate contact. */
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

/** A product or service on the price list. An invoice line copies what it needs, so changing an item never alters a document already written. */
export const itemSchema = z
  .object({
    name: text(200).min(2),
    description: optText(300),
    sku: optText(60),
    /** What it is counted in: "bag", "hour", "carton". */
    unit: optText(30),
    unitPrice: kobo,
    /** What it costs to buy, if known. Suggested on supplier bills. */
    costPrice: kobo.nullable().optional(),
    taxRateBp: z.number().int().min(0).max(10_000).optional(),
    /** Count this item in stock: purchases add to it, sales take from it. For goods, not services. */
    trackStock: z.boolean().optional(),
  })
  .strict();

/** A correction to the stock of one item: a count, a loss, a gift, opening stock. Positive adds, negative removes. */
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
    /** Where the value goes: an expense account for a loss, an equity or income account for opening stock or a gain. */
    accountId: z.string().uuid().optional(),
  })
  .strict();
export const updateItemSchema = itemSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .strict();

/** Quantity is a decimal string with up to three places, so no floating point reaches the money maths. */
export const lineSchema = z
  .object({
    description: text(300).min(1),
    quantity: z.string().regex(/^\d{1,9}(\.\d{1,3})?$/, 'Up to three decimal places'),
    unitPrice: kobo,
    discountBp: z.number().int().min(0).max(10_000).optional(),
    taxRateBp: z.number().int().min(0).max(10_000).optional(),
    /** The catalogue item this line sells, when it was picked from the list. Its cost is saved with the sale so profit can be worked out. */
    itemId: z.string().uuid().optional(),
    /** Optional alternate unit of measure; converted to the item's base UoM via `uom_conversions` when deducting/receiving stock (INV-003). */
    uomId: z.string().uuid().optional(),
    /** The income account this line earns into. Blank uses the company's default sales revenue account. */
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
    /** Who made the sale. Printed on the invoice and counted in "Sales by sales person". */
    salesPersonId: z.string().uuid().nullable().optional(),
    /** One of the customer's locations, when they have several sites: the invoice is addressed there. */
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
    amount: kobo,
    reference: optText(120),
    notes: optText(500),
    branchId: z.string().uuid().optional(),
    /** Which bank account it was paid into. Omit for the main one. Not for cash. */
    bankAccountId: z.string().uuid().optional(),
    /** Who made the sale, named on the receipt. Omit to leave it blank. */
    salesPersonId: z.string().uuid().optional(),
    /** Omit to pay the oldest invoices first. */
    allocations: allocationsSchema.optional(),
  })
  .strict();

export const applyCreditSchema = z.object({ allocations: allocationsSchema.min(1) }).strict();

export const creditNoteSchema = z
  .object({
    invoiceId: z.string().uuid(),
    issueDate: date,
    reason: text(500).min(1),
    /** A line with `returned` set puts those goods back in stock. */
    lines: z
      .array(lineSchema.extend({ returned: z.boolean().optional() }).strict())
      .min(1)
      .max(200),
  })
  .strict();

export const cancelSchema = z.object({ reason: text(500).min(3) }).strict();

/** A sale paid for on the spot (ACC-044): invoice, ledger entry and receipt in one step. */
export const quickSaleSchema = z
  .object({
    /** Omit for a walk-in customer. */
    contactId: z.string().uuid().optional(),
    lines: z.array(lineSchema).min(1).max(100),
    method: z.enum(['cash', 'bank_transfer', 'cheque', 'card', 'pos', 'mobile_money']),
    /** What the customer handed over, so the change can be shown. Must cover the total. */
    amountTendered: kobo.optional(),
    /** Who made the sale, named on the receipt. Omit to leave it blank. */
    salesPersonId: z.string().uuid().optional(),
    reference: optText(120),
    branchId: z.string().uuid().optional(),
    bankAccountId: z.string().uuid().optional(),
  })
  .strict();

const qty = z.string().regex(/^\d{1,9}(\.\d{1,3})?$/, 'Up to three decimal places');
const waybillLine = z
  .object({
    /** The invoice line this sends goods for. Omit on a stand-alone waybill. */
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
    /** One of the customer's locations: its address is used when no delivery address is typed. */
    locationId: z.string().uuid().optional(),
    deliveryAddress: optText(400),
    vehicle: optText(60),
    driver: optText(120),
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
    notes: optText(500),
  })
  .strict();

export const dispatchSchema = z
  .object({
    dispatchDate: date.optional(),
    vehicle: optText(60),
    driver: optText(120),
  })
  .strict();

/** Confirming delivery: who received it, and how much of each line actually arrived. */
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
