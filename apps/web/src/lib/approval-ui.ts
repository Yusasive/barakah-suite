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
  })[docType] ?? 'file-check';

/** How each step in a request's history looks on the timeline. */
export const STEP_TONE: Record<string, string> = {
  create: 'grey',
  submit: 'blue',
  approve: 'green',
  reject: 'red',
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
  reopen: 'clock',
  cancel: 'ban',
  pay: 'banknote',
  post: 'check-check',
};
