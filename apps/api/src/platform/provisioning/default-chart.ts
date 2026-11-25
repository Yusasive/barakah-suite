/**
 * Default chart of accounts, version 1 (PRD ACC-001, ACC-002). One numbering pattern:
 * 1xxx assets, 2xxx liabilities, 3xxx equity, 4xxx income, 5xxx cost of sales, 6xxx expenses.
 * Islamic accounts are system accounts: they cannot be deleted.
 */
export const CHART_VERSION = 1;

export interface ChartAccount {
  code: string;
  name: string;
  type: 'asset' | 'liability' | 'equity' | 'income' | 'expense';
  subtype: string;
  parent?: string;
  system?: boolean;
  header?: boolean;
}

export const DEFAULT_CHART: ChartAccount[] = [
  { code: '1000', name: 'Assets', type: 'asset', subtype: 'header', header: true },
  { code: '1100', name: 'Cash on hand', type: 'asset', subtype: 'cash', parent: '1000' },
  { code: '1110', name: 'Bank', type: 'asset', subtype: 'bank', parent: '1000' },
  {
    code: '1200',
    name: 'Accounts receivable',
    type: 'asset',
    subtype: 'receivable',
    parent: '1000',
    system: true,
  },
  { code: '1300', name: 'VAT input', type: 'asset', subtype: 'tax', parent: '1000', system: true },
  {
    code: '1400',
    name: 'Inventory',
    type: 'asset',
    subtype: 'inventory',
    parent: '1000',
    system: true,
  },
  { code: '1500', name: 'Prepayments', type: 'asset', subtype: 'current_asset', parent: '1000' },
  {
    code: '1600',
    name: 'Fixed assets at cost',
    type: 'asset',
    subtype: 'fixed_asset',
    parent: '1000',
  },
  {
    code: '1610',
    name: 'Accumulated depreciation',
    type: 'asset',
    subtype: 'fixed_asset',
    parent: '1000',
    system: true,
  },
  {
    code: '1700',
    name: 'Murabaha receivables',
    type: 'asset',
    subtype: 'islamic_receivable',
    parent: '1000',
    system: true,
  },
  {
    code: '1710',
    name: 'Ijarah receivables',
    type: 'asset',
    subtype: 'islamic_receivable',
    parent: '1000',
    system: true,
  },

  { code: '2000', name: 'Liabilities', type: 'liability', subtype: 'header', header: true },
  {
    code: '2100',
    name: 'Accounts payable',
    type: 'liability',
    subtype: 'payable',
    parent: '2000',
    system: true,
  },
  {
    code: '2150',
    name: 'Employee reimbursements payable',
    type: 'liability',
    subtype: 'reimbursements',
    parent: '2000',
    system: true,
  },
  {
    code: '2300',
    name: 'VAT output',
    type: 'liability',
    subtype: 'tax',
    parent: '2000',
    system: true,
  },
  {
    code: '2400',
    name: 'Payroll liabilities',
    type: 'liability',
    subtype: 'header',
    parent: '2000',
    header: true,
  },
  {
    code: '2410',
    name: 'PAYE payable',
    type: 'liability',
    subtype: 'payroll_tax',
    parent: '2400',
    system: true,
  },
  {
    code: '2420',
    name: 'Pension payable',
    type: 'liability',
    subtype: 'payroll_tax',
    parent: '2400',
    system: true,
  },
  {
    code: '2430',
    name: 'National Housing Fund payable',
    type: 'liability',
    subtype: 'payroll_tax',
    parent: '2400',
    system: true,
  },
  {
    code: '2440',
    name: 'Salaries payable',
    type: 'liability',
    subtype: 'payroll',
    parent: '2400',
    system: true,
  },
  {
    code: '2500',
    name: 'Zakah payable',
    type: 'liability',
    subtype: 'islamic',
    parent: '2000',
    system: true,
  },
  {
    code: '2600',
    name: 'Non-Sharia-compliant income',
    type: 'liability',
    subtype: 'islamic',
    parent: '2000',
    system: true,
  },
  {
    code: '2610',
    name: 'Purification account',
    type: 'liability',
    subtype: 'islamic',
    parent: '2000',
    system: true,
  },

  { code: '3000', name: 'Equity', type: 'equity', subtype: 'header', header: true },
  { code: '3100', name: "Owner's capital", type: 'equity', subtype: 'capital', parent: '3000' },
  {
    code: '3200',
    name: 'Retained earnings',
    type: 'equity',
    subtype: 'retained',
    parent: '3000',
    system: true,
  },
  {
    code: '3300',
    name: 'Restricted fund balances',
    type: 'equity',
    subtype: 'fund',
    parent: '3000',
    system: true,
  },
  {
    code: '3310',
    name: 'Waqf fund',
    type: 'equity',
    subtype: 'fund',
    parent: '3000',
    system: true,
  },
  {
    code: '3320',
    name: 'Sadaqah fund',
    type: 'equity',
    subtype: 'fund',
    parent: '3000',
    system: true,
  },
  {
    code: '3330',
    name: 'Qard hasan fund',
    type: 'equity',
    subtype: 'fund',
    parent: '3000',
    system: true,
  },

  { code: '4000', name: 'Sales', type: 'income', subtype: 'revenue', system: true },
  { code: '4100', name: 'Other income', type: 'income', subtype: 'other_income' },
  {
    code: '4200',
    name: 'Musharakah income',
    type: 'income',
    subtype: 'islamic_income',
    system: true,
  },
  {
    code: '4210',
    name: 'Mudarabah income',
    type: 'income',
    subtype: 'islamic_income',
    system: true,
  },

  { code: '5000', name: 'Cost of goods sold', type: 'expense', subtype: 'cogs', system: true },

  { code: '6000', name: 'Operating expenses', type: 'expense', subtype: 'header', header: true },
  {
    code: '6100',
    name: 'Salaries and wages',
    type: 'expense',
    subtype: 'payroll',
    parent: '6000',
    system: true,
  },
  {
    code: '6110',
    name: 'Employer pension contribution',
    type: 'expense',
    subtype: 'payroll',
    parent: '6000',
  },
  { code: '6200', name: 'Rent', type: 'expense', subtype: 'operating', parent: '6000' },
  { code: '6300', name: 'Utilities', type: 'expense', subtype: 'operating', parent: '6000' },
  {
    code: '6400',
    name: 'Transport and delivery',
    type: 'expense',
    subtype: 'operating',
    parent: '6000',
  },
  {
    code: '6500',
    name: 'Depreciation expense',
    type: 'expense',
    subtype: 'depreciation',
    parent: '6000',
    system: true,
  },
  { code: '6600', name: 'Bank charges', type: 'expense', subtype: 'operating', parent: '6000' },
  {
    code: '6700',
    name: 'Zakah distribution',
    type: 'expense',
    subtype: 'islamic',
    parent: '6000',
    system: true,
  },
  {
    code: '6710',
    name: 'Charity distribution',
    type: 'expense',
    subtype: 'islamic',
    parent: '6000',
    system: true,
  },
  {
    code: '6900',
    name: 'Takaful contributions',
    type: 'expense',
    subtype: 'islamic',
    parent: '6000',
    system: true,
  },
];

/** Which account each kind of posting uses (TRD 7.1). Editable per company without code changes. */
export const DEFAULT_MAPPINGS: Record<string, string> = {
  CASH: '1100',
  BANK_DEFAULT: '1110',
  AR_CONTROL: '1200',
  VAT_INPUT: '1300',
  INVENTORY: '1400',
  ACCUM_DEPRECIATION: '1610',
  AP_CONTROL: '2100',
  EMP_PAYABLE: '2150',
  VAT_OUTPUT: '2300',
  PAYE_PAYABLE: '2410',
  PENSION_PAYABLE: '2420',
  NHF_PAYABLE: '2430',
  SALARIES_PAYABLE: '2440',
  ZAKAH_PAYABLE: '2500',
  NON_COMPLIANT_INCOME: '2600',
  FUND_RESTRICTED_NET: '3300',
  SALES_REVENUE: '4000',
  COGS: '5000',
  PAYROLL_EXPENSE: '6100',
  DEPRECIATION_EXPENSE: '6500',
  ZAKAH_DISTRIBUTION: '6700',
  CHARITY_DISTRIBUTION: '6710',
};

export const DEFAULT_ROLES: Array<{ key: string; name: string }> = [
  { key: 'owner', name: 'Owner' },
  { key: 'admin', name: 'Admin' },
  { key: 'accountant', name: 'Accountant' },
  { key: 'hr_officer', name: 'HR Officer' },
  { key: 'payroll_officer', name: 'Payroll Officer' },
  { key: 'store_officer', name: 'Store Officer' },
  { key: 'sales', name: 'Sales' },
  { key: 'project_manager', name: 'Project Manager' },
  { key: 'foundation_admin', name: 'Foundation Admin' },
  { key: 'read_only', name: 'Read-only' },
];

/** Gap-free document numbering (PRD ACC-041). */
export const DEFAULT_SEQUENCES: Array<{ docType: string; prefix: string }> = [
  { docType: 'sales_invoice', prefix: 'INV-' },
  { docType: 'bill', prefix: 'BILL-' },
  { docType: 'receipt', prefix: 'RCT-' },
  { docType: 'payment', prefix: 'PAY-' },
  { docType: 'journal', prefix: 'JE-' },
  { docType: 'payroll', prefix: 'PR-' },
  { docType: 'waybill', prefix: 'WB-' },
  { docType: 'stock_entry', prefix: 'SE-' },
  { docType: 'donation_receipt', prefix: 'DR-' },
];
