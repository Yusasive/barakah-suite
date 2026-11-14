import type { CompanyRow } from './companies';

export interface Member {
  userId: string;
  name: string;
  email: string;
  phone: string | null;
  role: string;
  isOwner: boolean;
  status: string;
  lastActiveAt: string | null;
  joinedAt: string;
  twoStep: boolean;
  emailConfirmed: boolean;
  locked: boolean;
  googleOnly: boolean;
}
export interface PendingInvite {
  id: string;
  email: string;
  role: string;
  sentAt: string;
  expiresAt: string;
  expired: boolean;
}
export interface Invoice {
  id: string;
  number: string;
  kind: string;
  plan: string;
  period: string;
  total: string;
  status: string;
  createdAt: string;
  paidAt: string | null;
  provider: string | null;
  method: string | null;
  reference: string | null;
}
export interface Followup {
  id: string;
  dueOn: string;
  note: string;
  done: boolean;
  assignedTo: { id: string; name: string } | null;
  createdBy: string | null;
}
export interface Approval {
  id: string;
  action: string;
  reason: string;
  requestedBy: string;
  requestedAt: string;
  expiresAt: string;
  userId: string | null;
}

export interface CompanyDetail {
  company: CompanyRow & {
    address: string | null;
    phone: string | null;
    email: string | null;
    category: string | null;
    country: string | null;
    statusChangedAt: string | null;
    statusChangedBy: string | null;
    ownerVerified: boolean;
  };
  /** What this staff member's role may do. The server checks every request; this only shows or hides buttons. */
  permissions: string[];
  subscription: {
    storedStatus: string;
    billingPeriod: string;
    trialEndsAt: string | null;
    periodStart: string | null;
    periodEnd: string | null;
    graceDays: number;
    cancelAtPeriodEnd: boolean;
    planKey: string;
    planName: string;
    seatLimit: number | null;
    modules: string[];
    monthlyPrice: string;
    yearlyPrice: string;
    pendingPlan: string | null;
    pendingPeriod: string | null;
  } | null;
  usage: { seats: number; seatLimit: number | null } | null;
  people: { members: Member[]; invitations: PendingInvite[] } | null;
  billing: { totalPaid: string; openInvoices: number; invoices: Invoice[] } | null;
  activity: {
    events: Array<{
      at: string;
      who: string;
      role: string | null;
      module: string;
      action: string;
      category: string;
      summary: string | null;
    }>;
    emails: Array<{
      kind: string;
      to: string;
      subject: string | null;
      status: string;
      attempts: number;
      at: string;
      sentAt: string | null;
      error: string | null;
    }>;
  } | null;
  tools: {
    notes: Array<{ id: string; by: string; body: string; at: string }>;
    tags: string[];
    followups: Followup[];
    assignee: { id: string; name: string } | null;
  };
  approvals: Approval[];
}
