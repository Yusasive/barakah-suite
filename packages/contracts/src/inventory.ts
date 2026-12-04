import { z } from 'zod';

const kobo = z.string().regex(/^\d{1,15}$/, 'Amount in kobo, digits only');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const text = (max: number) => z.string().trim().max(max);
const optText = (max: number) => text(max).optional();
const positiveQty = z
  .string()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, 'A positive number with up to three decimal places');
const signedQty = z
  .string()
  .regex(/^-?\d{1,9}(\.\d{1,3})?$/, 'A number with up to three decimal places, minus to remove');

export const ITEM_TYPES = ['stock', 'service', 'consumable'] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const STOCK_ENTRY_KINDS = ['receipt', 'issue', 'transfer', 'adjustment', 'opening'] as const;
export type StockEntryKind = (typeof STOCK_ENTRY_KINDS)[number];

export const itemGroupSchema = z
  .object({
    name: text(120).min(2),
    description: optText(300),
  })
  .strict();

export const updateItemGroupSchema = itemGroupSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .strict();

export const uomSchema = z
  .object({
    name: text(60).min(1),
    symbol: text(20).min(1),
  })
  .strict();

export const updateUomSchema = uomSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .strict();

export const uomConversionSchema = z
  .object({
    itemId: z.string().uuid().optional(),
    fromUomId: z.string().uuid(),
    toUomId: z.string().uuid(),
    /** How many toUom units equal 1 fromUom unit (e.g. "12" for 1 carton = 12 pieces). */
    factor: positiveQty,
  })
  .strict()
  .refine((v) => v.fromUomId !== v.toUomId, {
    message: 'Choose two different units of measure',
    path: ['toUomId'],
  });

export const warehouseSchema = z
  .object({
    code: text(30).min(1),
    name: text(120).min(2),
    branchId: z.string().uuid().nullable().optional(),
    address: optText(300),
    isDefault: z.boolean().optional(),
  })
  .strict();

export const updateWarehouseSchema = warehouseSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .strict();

export const inventoryItemSchema = z
  .object({
    name: text(200).min(2),
    description: optText(300),
    sku: optText(60),
    itemType: z.enum(ITEM_TYPES).optional(),
    itemGroupId: z.string().uuid().nullable().optional(),
    uomId: z.string().uuid().nullable().optional(),
    unit: optText(30),
    unitPrice: kobo,
    costPrice: kobo.nullable().optional(),
    reorderLevel: positiveQty.optional(),
    taxRateBp: z.number().int().min(0).max(10_000).optional(),
    trackStock: z.boolean().optional(),
    publishToVendorNetwork: z.boolean().optional(),
  })
  .strict();

export const updateInventoryItemSchema = inventoryItemSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .strict();

export const stockEntryLineSchema = z
  .object({
    itemId: z.string().uuid(),
    /** Optional alternate UoM; converted to the item's base UoM using uom_conversions. */
    uomId: z.string().uuid().optional(),
    /** Signed for adjustments; positive for receipts, issues, transfers and opening stock. */
    quantity: signedQty,
    /** Unit cost in kobo per base unit (required for receipts, opening stock, and positive adjustments when value should be booked). */
    unitCost: kobo.optional(),
    note: optText(300),
    /** The dates printed on the pack, for consumables coming in (receipts, opening stock, positive adjustments). */
    manufactureDate: date.optional(),
    expiryDate: date.optional(),
  })
  .strict()
  .refine((v) => !v.expiryDate || !v.manufactureDate || v.expiryDate >= v.manufactureDate, {
    message: 'The expiry date cannot be before the manufacturing date',
    path: ['expiryDate'],
  });

export const stockEntrySchema = z
  .object({
    kind: z.enum(STOCK_ENTRY_KINDS),
    entryDate: date,
    warehouseId: z.string().uuid().optional(),
    toWarehouseId: z.string().uuid().optional(),
    /** Contra ledger account (e.g. Owner's capital for opening stock, expense for issue/loss, etc.). */
    contraAccountId: z.string().uuid().optional(),
    reference: optText(120),
    note: optText(500),
    lines: z.array(stockEntryLineSchema).min(1).max(200),
  })
  .strict()
  .refine(
    (v) =>
      v.kind === 'transfer'
        ? Boolean(v.toWarehouseId && v.toWarehouseId !== v.warehouseId)
        : !v.toWarehouseId,
    {
      message:
        'A transfer needs a different destination warehouse; other entries take one warehouse',
      path: ['toWarehouseId'],
    },
  );

export const inventoryImportSchema = z
  .object({
    csv: z.string().min(1).max(500_000),
    commit: z.boolean(),
    warehouseId: z.string().uuid().optional(),
    openingAccountId: z.string().uuid().optional(),
    openingDate: date.optional(),
  })
  .strict();
