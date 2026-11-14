/** What the journal screens share: the shapes the API returns and the words for where an entry came from. */
export interface JournalRow {
  id: string;
  number: number;
  date: string;
  source: string;
  memo: string | null;
  reversal: boolean;
  total: string;
}
export const SOURCE_LABEL: Record<string, string> = {
  manual_journal: 'Manual journal',
  sales_invoice: 'Invoice',
  receipt: 'Receipt',
  credit_note: 'Credit note',
  bill: 'Bill',
  supplier_payment: 'Supplier payment',
  requisition: 'Requisition',
  transfer: 'Bank transfer',
  bank_opening_balance: 'Opening balance',
  bank_statement_line: 'Bank statement',
};
export const sourceLabel = (s: string) => SOURCE_LABEL[s] ?? s.replace(/_/g, ' ');

export interface JournalDoc {
  id: string;
  number: string;
  date: string;
  memo: string;
  state: string;
  workflowId: string;
  createdBy: { id: string; name: string };
  entryId: string | null;
  reverses: { id: string; number: number; memo: string | null } | null;
  total: string;
  lines: Array<{
    accountId: string;
    code: string;
    account: string;
    debit: string;
    credit: string;
    memo: string | null;
  }>;
}
