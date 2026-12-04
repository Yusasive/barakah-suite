export type DepreciationMethod = 'straight_line' | 'reducing_balance';

export interface AssetCategory {
  id: string;
  code: string | null;
  name: string;
  depreciationMethod: DepreciationMethod;
  usefulLifeMonths: number;
  residualValueBps: number;
  assetAccountId: string | null;
  accumDepAccountId: string | null;
  depExpenseAccountId: string | null;
  assetCount: number;
}

export interface FixedAsset {
  id: string;
  code: string;
  /** The code on the physical label, exactly as printed (e.g. LAP-0042). */
  tagCode: string | null;
  name: string;
  categoryId: string;
  categoryName: string;
  purchaseDate: string;
  capitalisationDate: string;
  purchaseCost: string;
  residualValue: string;
  usefulLifeMonths: number;
  depreciationMethod: DepreciationMethod;
  accumulatedDepreciation: string;
  netBookValue: string;
  supplierName: string | null;
  branchId: string | null;
  branchName: string | null;
  location: string | null;
  custodianId: string | null;
  custodianName: string | null;
  serialNumber: string | null;
  status: 'active' | 'under_maintenance' | 'disposed' | 'written_off';
}

export interface FixedAssetDetail extends FixedAsset {
  supplierId: string | null;
  billId: string | null;
  capitalisationJournalId: string | null;
  disposalDate: string | null;
  disposalProceeds: string | null;
  disposalGainLoss: string | null;
  disposalReason: string | null;
  disposalJournalId: string | null;
  notes: string | null;
  depreciationHistory: Array<{
    id: string;
    period: string;
    runDate: string;
    amount: string;
    accumulatedAfter: string;
    netBookValueAfter: string;
  }>;
  transfers: Array<{
    id: string;
    transferDate: string;
    fromBranch: string | null;
    toBranch: string | null;
    fromCustodian: string | null;
    toCustodian: string | null;
    fromLocation: string | null;
    toLocation: string | null;
    reason: string | null;
  }>;
  maintenanceLogs: Array<{
    id: string;
    maintenanceDate: string;
    nextDueDate: string | null;
    description: string;
    cost: string;
    capitalise: boolean;
    journalId: string | null;
  }>;
}

export interface DepreciationRun {
  id: string;
  periodYear: number;
  periodMonth: number;
  runDate: string;
  assetCount: number;
  totalAmount: string;
  journalId: string | null;
  createdByName: string | null;
}

export interface DepreciationRunDetail extends DepreciationRun {
  lines: Array<{
    id: string;
    assetId: string;
    assetCode: string;
    assetName: string;
    categoryName: string;
    amount: string;
    accumulatedAfter: string;
    netBookValueAfter: string;
  }>;
}

export const ASSET_STATUS_TONE: Record<
  string,
  'success' | 'warning' | 'danger' | 'info' | 'neutral'
> = {
  active: 'success',
  under_maintenance: 'warning',
  disposed: 'neutral',
  written_off: 'danger',
};

/** The answer to "is this tag code free?": and if not, the asset holding it, when this person may see that asset. */
export interface TagCheck {
  tagCode: string;
  available: boolean;
  problem: string | null;
  holder: { id: string; code: string; name: string; tagCode: string } | null;
}
