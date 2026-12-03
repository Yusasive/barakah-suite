/** Direct route to the underlying document so reviewers can inspect full details and decide there. */
export function docHref(docType: string, docId?: string | null): string | null {
  if (!docId) {
    if (docType === 'leave_request') return '/hr/leave';
    if (docType === 'funding_application') return '/halal-finance/funding';
    if (docType === 'kyc') return '/settings/kyc';
    return null;
  }
  switch (docType) {
    case 'sales_invoice':
      return `/accounting/invoices/${docId}`;
    case 'bill':
      return `/accounting/bills/${docId}`;
    case 'expense':
      return `/accounting/expenses/${docId}`;
    case 'requisition':
      return `/accounting/requisitions/${docId}`;
    case 'expense_payment':
      return `/accounting/supplier-payments/${docId}`;
    case 'journal':
      return `/accounting/journals/${docId}`;
    case 'payroll_run':
      return `/payroll/runs/${docId}`;
    case 'leave_request':
      return '/hr/leave';
    case 'funding_application':
      return '/halal-finance/funding';
    case 'kyc':
      return '/settings/kyc';
    default:
      return null;
  }
}

/** An icon for the kind of thing waiting for a decision. */
export const docIcon = (docType: string): string =>
  ({
    requisition: 'clipboard-list',
    expense_payment: 'banknote',
    payroll_run: 'users',
    journal: 'book-open-text',
    leave_request: 'calendar',
    funding_application: 'hand-coins',
    kyc: 'shield-check',
    sales_invoice: 'receipt',
    bill: 'file-text',
    expense: 'banknote',
  })[docType] ?? 'file-check';

/** How each step in a request's history looks on the timeline. */
export const STEP_TONE: Record<string, string> = {
  create: 'grey',
  submit: 'blue',
  approve: 'green',
  reject: 'red',
  request_changes: 'gold',
  start_review: 'blue',
  issue: 'green',
  void: 'red',
  reopen: 'gold',
  cancel: 'red',
  pay: 'green',
  post: 'green',
};
export const STEP_ICON: Record<string, string> = {
  create: 'plus',
  submit: 'arrow-up-right',
  approve: 'circle-check',
  reject: 'x',
  request_changes: 'clock',
  start_review: 'clock',
  issue: 'receipt',
  void: 'ban',
  reopen: 'clock',
  cancel: 'ban',
  pay: 'banknote',
  post: 'check-check',
};
