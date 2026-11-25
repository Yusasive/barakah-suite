export type Stage = 'new' | 'contacted' | 'qualified' | 'proposal' | 'won' | 'lost';

export const STAGES: Array<{ key: Stage; label: string }> = [
  { key: 'new', label: 'New' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'qualified', label: 'Qualified' },
  { key: 'proposal', label: 'Proposal' },
  { key: 'won', label: 'Won' },
  { key: 'lost', label: 'Lost' },
];

export const STAGE_TONE: Record<Stage, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  new: 'neutral',
  contacted: 'info',
  qualified: 'info',
  proposal: 'warning',
  won: 'success',
  lost: 'danger',
};

export interface Lead {
  id: string;
  title: string;
  contactId: string | null;
  name: string;
  phone: string | null;
  phoneE164: string | null;
  email: string | null;
  sourceId: string | null;
  sourceName: string | null;
  stage: Stage;
  expectedValue: string;
  expectedCloseDate: string | null;
  ownerId: string | null;
  ownerName: string | null;
  lostReason: string | null;
  notes: string | null;
  convertedInvoiceId: string | null;
  convertedAt: string | null;
}

export interface LeadSource {
  id: string;
  name: string;
  isActive: boolean;
  leads: number;
}

export interface CrmContact {
  id: string;
  name: string;
  contactPerson: string | null;
  email: string | null;
  phone: string | null;
  phoneE164: string | null;
  address: string | null;
  contactType: 'person' | 'company';
  tags: string[];
  notes: string | null;
  ownerId: string | null;
  isCustomer: boolean;
  isSupplier: boolean;
  isActive: boolean;
}

export interface Activity {
  id: string;
  kind: 'call' | 'meeting' | 'task';
  subject: string;
  dueAt: string;
  completedAt: string | null;
  overdue: boolean;
  leadId: string | null;
  leadTitle: string | null;
  contactId: string | null;
  contactName: string | null;
  ownerName: string | null;
  notes: string | null;
}

export interface CrmSummary {
  openLeads: number;
  openValue: string;
  wonThisMonth: number;
  overdueActivities: number;
  openActivities: number;
}
