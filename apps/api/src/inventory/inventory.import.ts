import { toMilli } from '@barakah/contracts';
import { parseCsv } from '../accounting/banking.logic.js';

export const INVENTORY_IMPORT_MAX_ROWS = 500;

type Field =
  | 'name'
  | 'sku'
  | 'itemType'
  | 'group'
  | 'unit'
  | 'unitPrice'
  | 'costPrice'
  | 'reorderLevel'
  | 'openingQty'
  | 'taxRate'
  | 'description';

const ALIASES: Record<Field, string[]> = {
  name: ['name', 'itemname', 'productname', 'item', 'product', 'title'],
  sku: ['sku', 'code', 'itemcode', 'productcode', 'barcode'],
  itemType: ['type', 'itemtype', 'kind'],
  group: ['group', 'itemgroup', 'category'],
  unit: ['unit', 'uom', 'unitofmeasure'],
  unitPrice: ['sellingprice', 'salesprice', 'unitprice', 'price', 'rate'],
  costPrice: ['costprice', 'purchaseprice', 'cost', 'buyingprice'],
  reorderLevel: ['reorderlevel', 'reorder', 'minstock', 'minimumstock'],
  openingQty: ['openingqty', 'openingquantity', 'openingstock', 'quantity', 'qty', 'stock'],
  taxRate: ['taxrate', 'vat', 'vatrate', 'tax'],
  description: ['description', 'desc', 'notes', 'details'],
};

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');

function parseNairaToKobo(raw: string): string | null {
  const cleaned = raw.replace(/[₦,\s]/g, '').replace(/^NGN/i, '');
  if (!cleaned) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [w, f = ''] = cleaned.split('.');
  return (BigInt(w!) * 100n + BigInt(f.padEnd(2, '0'))).toString();
}

function parseQtyStr(raw: string): string | null {
  const cleaned = raw.replace(/[,\s]/g, '');
  if (!cleaned) return null;
  if (!/^\d{1,9}(\.\d{1,3})?$/.test(cleaned)) return null;
  return cleaned;
}

export interface InventoryImportRow {
  line: number;
  name: string;
  sku?: string;
  status: 'ok' | 'invalid' | 'duplicate';
  reason?: string;
  data?: {
    name: string;
    sku?: string;
    itemType: 'stock' | 'service' | 'consumable';
    groupName?: string;
    unit?: string;
    unitPrice: string;
    costPrice?: string | null;
    reorderLevelMilli: string;
    openingQtyMilli: string;
    taxRateBp: number;
    description?: string;
  };
}

/**
 * Parses an items + opening stock CSV file (PRD INV-014).
 * Throws a RangeError with a plain message if the file has no usable header or exceeds the row limit.
 */
export function readInventoryCsv(text: string): {
  rows: InventoryImportRow[];
  ignoredColumns: string[];
} {
  const table = parseCsv(text);
  if (table.length < 2)
    throw new RangeError('The file needs a header row and at least one item row');

  const head = table[0]!.map(norm);
  const col = {} as Record<Field, number>;
  for (const f of Object.keys(ALIASES) as Field[]) {
    col[f] = head.findIndex((h) => ALIASES[f].includes(h));
  }
  if (col.name < 0)
    throw new RangeError(
      'There is no "Name" column. Add a first row with titles such as Name, SKU, Sales Price, Cost Price, Opening Stock',
    );

  const used = new Set(Object.values(col));
  const ignoredColumns = table[0]!.filter((_, i) => !used.has(i) && table[0]![i]!.trim() !== '');
  const body = table.slice(1);
  if (body.length > INVENTORY_IMPORT_MAX_ROWS) {
    throw new RangeError(
      `The file has ${body.length} rows. Import up to ${INVENTORY_IMPORT_MAX_ROWS} at a time`,
    );
  }

  const seenNames = new Set<string>();
  const seenSkus = new Set<string>();

  const rows = body.map((cells, i): InventoryImportRow => {
    const line = i + 2;
    const get = (f: Field) => (col[f] >= 0 ? (cells[col[f]] ?? '').trim() : '');
    const name = get('name');
    const sku = get('sku') || undefined;

    if (name.length < 2 || name.length > 200) {
      return {
        line,
        name,
        sku,
        status: 'invalid',
        reason: 'Item name must be 2 to 200 characters',
      };
    }

    const rawPrice = get('unitPrice');
    const unitPrice = rawPrice ? parseNairaToKobo(rawPrice) : '0';
    if (unitPrice === null) {
      return { line, name, sku, status: 'invalid', reason: `Invalid sales price "${rawPrice}"` };
    }

    const rawCost = get('costPrice');
    let costPrice: string | null = null;
    if (rawCost) {
      const parsed = parseNairaToKobo(rawCost);
      if (parsed === null) {
        return { line, name, sku, status: 'invalid', reason: `Invalid cost price "${rawCost}"` };
      }
      costPrice = parsed;
    }

    const rawType = get('itemType').toLowerCase();
    let itemType: 'stock' | 'service' | 'consumable' = 'stock';
    if (rawType) {
      if (rawType === 'stock' || rawType === 'goods' || rawType === 'product') itemType = 'stock';
      else if (rawType === 'service' || rawType === 'non-stock' || rawType === 'nonstock')
        itemType = 'service';
      else if (rawType === 'consumable') itemType = 'consumable';
      else
        return {
          line,
          name,
          sku,
          status: 'invalid',
          reason: `Unknown item type "${get('itemType')}" (use stock, service, or consumable)`,
        };
    }

    const rawReorder = get('reorderLevel');
    let reorderLevelMilli = '0';
    if (rawReorder) {
      const q = parseQtyStr(rawReorder);
      if (!q) {
        return {
          line,
          name,
          sku,
          status: 'invalid',
          reason: `Invalid reorder level "${rawReorder}"`,
        };
      }
      reorderLevelMilli = toMilli(q).toString();
    }

    const rawOpening = get('openingQty');
    let openingQtyMilli = '0';
    if (rawOpening) {
      const q = parseQtyStr(rawOpening);
      if (!q) {
        return {
          line,
          name,
          sku,
          status: 'invalid',
          reason: `Invalid opening stock "${rawOpening}"`,
        };
      }
      openingQtyMilli = toMilli(q).toString();
      if (BigInt(openingQtyMilli) > 0n && itemType !== 'stock') {
        return {
          line,
          name,
          sku,
          status: 'invalid',
          reason: 'Only stock items can have an opening quantity',
        };
      }
    }

    const rawTax = get('taxRate').replace(/[%\s]/g, '');
    let taxRateBp = 0;
    if (rawTax) {
      const num = Number(rawTax);
      if (!Number.isFinite(num) || num < 0 || num > 100) {
        return {
          line,
          name,
          sku,
          status: 'invalid',
          reason: `Invalid tax rate "${get('taxRate')}"`,
        };
      }
      taxRateBp = Math.round(num * 100);
    }

    const nameKey = name.toLowerCase();
    const skuKey = sku?.toLowerCase();
    let dup: string | undefined;
    if (seenNames.has(nameKey)) dup = 'The same item name appears earlier in the file';
    else if (skuKey && seenSkus.has(skuKey)) dup = 'The same SKU appears earlier in the file';

    seenNames.add(nameKey);
    if (skuKey) seenSkus.add(skuKey);

    const data = {
      name,
      sku,
      itemType,
      groupName: get('group') || undefined,
      unit: get('unit') || undefined,
      unitPrice,
      costPrice,
      reorderLevelMilli,
      openingQtyMilli,
      taxRateBp,
      description: get('description') || undefined,
    };

    return dup
      ? { line, name, sku, status: 'duplicate', reason: dup, data }
      : { line, name, sku, status: 'ok', data };
  });

  return { rows, ignoredColumns };
}
