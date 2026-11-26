export type ProjectStatus = 'planning' | 'active' | 'on_hold' | 'completed' | 'cancelled';

/** Single unified status list shared across forms, filters, and data (PRJ-001). */
export const PROJECT_STATUSES: Array<{ key: ProjectStatus; label: string }> = [
  { key: 'planning', label: 'Planning' },
  { key: 'active', label: 'Active' },
  { key: 'on_hold', label: 'On hold' },
  { key: 'completed', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' },
];

export const PROJECT_STATUS_TONE: Record<
  ProjectStatus,
  'success' | 'warning' | 'danger' | 'info' | 'neutral'
> = {
  planning: 'neutral',
  active: 'info',
  on_hold: 'warning',
  completed: 'success',
  cancelled: 'danger',
};

export interface ProjectSummary {
  id: string;
  code: string;
  name: string;
  clientId: string | null;
  clientName: string | null;
  managerId: string | null;
  managerName: string | null;
  branchName: string | null;
  startDate: string;
  endDate: string | null;
  budget: string;
  status: ProjectStatus;
  revenue: string;
  cost: string;
  profit: string;
  marginBps: number | null;
  overBudget: boolean;
  utilisationBps: number;
  progressPct: number;
  totalTasks: number;
  doneTasks: number;
}

export interface ProjectDetail extends Omit<ProjectSummary, 'totalTasks' | 'doneTasks'> {
  branchId: string | null;
  description: string | null;
  variance: string;
  budgetLines: Array<{
    id: string;
    category: string;
    accountId: string | null;
    accountCode: string | null;
    accountName: string | null;
    budgetAmount: string;
    actualAmount: string;
    variance: string;
    overBudget: boolean;
    notes: string | null;
  }>;
  tasks: Array<{
    id: string;
    title: string;
    isMilestone: boolean;
    ownerId: string | null;
    ownerName: string | null;
    dueDate: string | null;
    status: 'todo' | 'in_progress' | 'done';
  }>;
  timesheets: Array<{
    id: string;
    employeeId: string | null;
    employeeName: string | null;
    workDate: string;
    hoursHundredths: number;
    hourlyRate: string;
    cost: string;
    category: string;
    notes: string | null;
  }>;
  linkedDocuments: {
    invoices: Array<{
      id: string;
      number: string;
      date: string;
      dueDate: string;
      amount: string;
      total: string;
      paid: string;
      balance: string;
      status: string;
      /** For payment follow-up: what is still owed on it. */
      paymentStatus: 'draft' | 'cancelled' | 'paid' | 'partially_paid' | 'unpaid' | 'overdue';
      contact: { id: string; name: string };
    }>;
    bills: Array<{ id: string; number: string; date: string; amount: string; status: string }>;
    expenses: Array<{
      id: string;
      number: string | null;
      title: string;
      date: string;
      amount: string;
      status: string;
    }>;
    requisitions: Array<{
      id: string;
      number: string;
      title: string;
      date: string;
      amount: string;
      status: string;
    }>;
    payrollRuns: Array<{ id: string; period: string; amount: string; status: string }>;
  };
}
