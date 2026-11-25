export interface InventoryItem {
  id: string;
  name: string;
  description: string | null;
  sku: string | null;
  itemType: 'stock' | 'service' | 'consumable';
  itemGroupId: string | null;
  groupName: string | null;
  uomId: string | null;
  uomName: string | null;
  uomSymbol: string | null;
  unit: string | null;
  unitPrice: string;
  costPrice: string | null;
  reorderLevelMilli: string;
  taxRateBp: number;
  isActive: boolean;
  trackStock: boolean;
  stockMilli: string | null;
  avgCost: string | null;
  totalValue: string | null;
  lowStock: boolean;
}

export interface Warehouse {
  id: string;
  code: string;
  name: string;
  address: string | null;
  branchId: string | null;
  branchName: string | null;
  isDefault: boolean;
  isActive: boolean;
  totalValue: string;
  itemCount: number;
}

export interface ItemGroup {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  itemCount: number;
}

export interface Uom {
  id: string;
  name: string;
  symbol: string;
  isActive: boolean;
}

export interface UomConversion {
  id: string;
  itemId: string | null;
  itemName: string | null;
  fromUomId: string;
  fromName: string;
  fromSymbol: string;
  toUomId: string;
  toName: string;
  toSymbol: string;
  factorMilli: string;
}

export interface StockEntrySummary {
  id: string;
  number: string;
  kind: 'receipt' | 'issue' | 'transfer' | 'adjustment' | 'opening';
  entryDate: string;
  warehouseId: string;
  warehouseName: string;
  toWarehouseId: string | null;
  toWarehouseName: string | null;
  journalEntryId: string | null;
  reference: string | null;
  note: string | null;
  createdByName: string | null;
  lineCount: number;
  totalValue: string;
}

export function fmtQty(milli: string | null | undefined): string {
  if (!milli) return '0';
  const v = BigInt(milli);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const f = (abs % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${abs / 1000n}${f ? `.${f}` : ''}`;
}
