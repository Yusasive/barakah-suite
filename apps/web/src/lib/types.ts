/** The parts of the API's answers the screens use. Amounts are kobo as text. */
export interface InvoiceRow {
  id: string;
  number: string | null;
  status: string;
  contact: { id: string; name: string };
  issueDate: string;
  dueDate: string;
  total: string;
  outstanding: string;
}
export interface InvoiceLine {
  lineNo: number;
  description: string;
  quantityMilli: string;
  unitPrice: string;
  discountBp: number;
  taxRateBp: number;
  net: string;
  vat: string;
  total: string;
}
export interface Invoice {
  id: string;
  number: string | null;
  status: string;
  contact: { id: string; name: string };
  issueDate: string;
  dueDate: string;
  currency: string;
  totals: { gross: string; discount: string; net: string; vat: string; total: string };
  settled: string;
  outstanding: string;
  notes: string | null;
  cancelReason: string | null;
  lines: InvoiceLine[];
  payments: Array<{ type: string; id: string; amount: string; at: string }>;
}
export interface Contact {
  id: string;
  name: string;
  contactPerson: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  taxId: string | null;
  isCustomer: boolean;
  isSupplier: boolean;
  creditLimit: string | null;
  paymentTermsDays: number;
  isActive: boolean;
  balance?: string;
}
export interface Ageing {
  asOf: string;
  totals: {
    total: string;
    unappliedCredit: string;
    net: string;
    current: string;
    d1_30: string;
    d31_60: string;
    d61_90: string;
    over_90: string;
  };
}
export interface CashAndBank {
  total: string;
  accounts: Array<{ accountId: string; name: string; kind: string; balance: string }>;
}
export interface ProfitAndLoss {
  from: string;
  to: string;
  income: { total: string };
  expenses: { total: string };
  netProfit: string;
}
