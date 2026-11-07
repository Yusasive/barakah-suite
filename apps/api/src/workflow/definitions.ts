/**
 * Built-in approval workflows (PRD WF-001), as data. Each says which states exist, which action moves a document between
 * them, and which permission that action needs. Tuning per company (approvers, thresholds, steps) lives in the database.
 * A transition marked `system` is not a person's action: only code (a posting, a payment) may take it.
 */
export interface Transition {
  action: string;
  from: string | string[];
  to: string;
  /** Permission the actor must hold. Omitted for system transitions. */
  permission?: string;
  /** Rejecting, cancelling and similar actions must explain themselves (WF-005). */
  requireComment?: boolean;
  system?: boolean;
  /** An approval: counts towards the required number, and the creator and repeat approvers are barred. */
  approval?: boolean;
  /** Only the person who created the document may do this (for example withdrawing their own request). */
  creatorOnly?: boolean;
}

export interface WorkflowDef {
  docType: string;
  label: string;
  initial: string;
  states: string[];
  transitions: Transition[];
  /** Whether company settings (steps, threshold, approver role) apply. */
  configurable: boolean;
}

const submit = (permission: string): Transition => ({
  action: 'submit',
  from: 'draft',
  to: 'pending_approval',
  permission,
});
const approve = (permission: string): Transition => ({
  action: 'approve',
  from: 'pending_approval',
  to: 'approved',
  permission,
  approval: true,
});
const reject = (permission: string): Transition => ({
  action: 'reject',
  from: 'pending_approval',
  to: 'rejected',
  permission,
  requireComment: true,
});
/** A rejected item returns to its author, who can edit and submit it again (WF-005). */
const reopen = (permission: string): Transition => ({
  action: 'reopen',
  from: 'rejected',
  to: 'draft',
  permission,
  creatorOnly: true,
});
const cancel = (): Transition => ({
  action: 'cancel',
  from: ['draft', 'pending_approval', 'rejected'],
  to: 'cancelled',
  creatorOnly: true,
  requireComment: true,
});

export const WORKFLOWS: Record<string, WorkflowDef> = {
  requisition: {
    docType: 'requisition',
    label: 'Requisition',
    initial: 'draft',
    configurable: true,
    states: ['draft', 'pending_approval', 'approved', 'rejected', 'paid', 'cancelled'],
    transitions: [
      submit('accounting:requisition:create'),
      approve('accounting:requisition:approve'),
      reject('accounting:requisition:approve'),
      reopen('accounting:requisition:create'),
      cancel(),
      { action: 'pay', from: 'approved', to: 'paid', permission: 'accounting:payment:create' },
    ],
  },
  expense_payment: {
    docType: 'expense_payment',
    label: 'Payment',
    initial: 'draft',
    configurable: true,
    states: ['draft', 'pending_approval', 'approved', 'rejected', 'posted', 'cancelled'],
    transitions: [
      submit('accounting:payment:create'),
      approve('accounting:payment:approve'),
      reject('accounting:payment:approve'),
      reopen('accounting:payment:create'),
      cancel(),
      { action: 'post', from: 'approved', to: 'posted', system: true },
    ],
  },
  payroll_run: {
    docType: 'payroll_run',
    label: 'Pay run',
    initial: 'draft',
    configurable: true,
    states: ['draft', 'pending_approval', 'approved', 'rejected', 'posted', 'paid', 'cancelled'],
    transitions: [
      submit('payroll:run:create'),
      approve('payroll:run:approve'),
      reject('payroll:run:approve'),
      reopen('payroll:run:create'),
      cancel(),
      { action: 'post', from: 'approved', to: 'posted', system: true },
      { action: 'pay', from: 'posted', to: 'paid', permission: 'payroll:run:approve' },
    ],
  },
  journal: {
    docType: 'journal',
    label: 'Manual journal',
    initial: 'draft',
    configurable: true,
    states: ['draft', 'pending_approval', 'approved', 'rejected', 'posted', 'cancelled'],
    transitions: [
      submit('accounting:journal:create'),
      approve('accounting:journal:approve'),
      reject('accounting:journal:approve'),
      reopen('accounting:journal:create'),
      cancel(),
      { action: 'post', from: 'approved', to: 'posted', system: true },
    ],
  },
  leave_request: {
    docType: 'leave_request',
    label: 'Leave request',
    initial: 'draft',
    configurable: true,
    states: ['draft', 'pending_approval', 'approved', 'rejected', 'cancelled'],
    transitions: [
      submit('hr:leave:create'),
      approve('hr:leave:approve'),
      reject('hr:leave:approve'),
      reopen('hr:leave:create'),
      cancel(),
    ],
  },
  funding_application: {
    docType: 'funding_application',
    label: 'Funding application',
    initial: 'draft',
    configurable: false,
    states: [
      'draft',
      'submitted',
      'under_review',
      'more_info_requested',
      'offer_made',
      'accepted',
      'declined',
      'withdrawn',
      'closed',
    ],
    transitions: [
      {
        action: 'submit',
        from: 'draft',
        to: 'submitted',
        permission: 'funding:application:create',
      },
      {
        action: 'withdraw',
        from: ['draft', 'submitted', 'under_review', 'more_info_requested'],
        to: 'withdrawn',
        permission: 'funding:application:edit',
        requireComment: true,
      },
      { action: 'start_review', from: 'submitted', to: 'under_review', system: true },
      { action: 'request_info', from: 'under_review', to: 'more_info_requested', system: true },
      {
        action: 'provide_info',
        from: 'more_info_requested',
        to: 'under_review',
        permission: 'funding:application:edit',
      },
      { action: 'make_offer', from: 'under_review', to: 'offer_made', system: true },
      { action: 'decline', from: 'under_review', to: 'declined', system: true },
      {
        action: 'accept_offer',
        from: 'offer_made',
        to: 'accepted',
        permission: 'funding:application:approve',
      },
      { action: 'close', from: ['accepted', 'declined', 'withdrawn'], to: 'closed', system: true },
    ],
  },
  kyc: {
    docType: 'kyc',
    label: 'Identity verification',
    initial: 'draft',
    configurable: false,
    states: ['draft', 'submitted', 'under_review', 'verified', 'rejected'],
    transitions: [
      {
        action: 'submit',
        from: ['draft', 'rejected'],
        to: 'submitted',
        permission: 'org:settings:edit',
      },
      { action: 'start_review', from: 'submitted', to: 'under_review', system: true },
      { action: 'verify', from: 'under_review', to: 'verified', system: true },
      {
        action: 'reject',
        from: 'under_review',
        to: 'rejected',
        system: true,
        requireComment: true,
      },
    ],
  },
};

export const docTypes = Object.keys(WORKFLOWS);

export function transitionFor(
  def: WorkflowDef,
  state: string,
  action: string,
): Transition | undefined {
  return def.transitions.find(
    (t) =>
      t.action === action && (Array.isArray(t.from) ? t.from.includes(state) : t.from === state),
  );
}
