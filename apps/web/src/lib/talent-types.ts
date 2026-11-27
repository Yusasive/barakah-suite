/** What the recruitment and performance screens receive from the API. */

export type ApplicationStatus =
  | 'received'
  | 'under_review'
  | 'shortlisted'
  | 'interview_scheduled'
  | 'interview_completed'
  | 'offer_extended'
  | 'hired'
  | 'rejected'
  | 'withdrawn';

export const APPLICATION_STAGES: Array<{ key: ApplicationStatus; label: string }> = [
  { key: 'received', label: 'Application received' },
  { key: 'under_review', label: 'Under review' },
  { key: 'shortlisted', label: 'Shortlisted' },
  { key: 'interview_scheduled', label: 'Interview scheduled' },
  { key: 'interview_completed', label: 'Interview completed' },
  { key: 'offer_extended', label: 'Offer extended' },
  { key: 'hired', label: 'Hired' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'withdrawn', label: 'Withdrawn' },
];
export const STAGE_LABEL = Object.fromEntries(
  APPLICATION_STAGES.map((s) => [s.key, s.label]),
) as Record<ApplicationStatus, string>;
export const STAGE_TONE: Record<
  ApplicationStatus,
  'info' | 'success' | 'warning' | 'danger' | 'neutral'
> = {
  received: 'info',
  under_review: 'info',
  shortlisted: 'warning',
  interview_scheduled: 'warning',
  interview_completed: 'warning',
  offer_extended: 'success',
  hired: 'success',
  rejected: 'danger',
  withdrawn: 'neutral',
};

export const JOB_TYPES: Record<string, string> = {
  full_time: 'Full time',
  part_time: 'Part time',
  contract: 'Contract',
  internship: 'Internship',
  temporary: 'Temporary',
};

export interface JobQuestion {
  id: string;
  label: string;
  type: 'text' | 'long_text' | 'yes_no' | 'number';
  required: boolean;
}

export interface Job {
  id: string;
  title: string;
  departmentId: string | null;
  departmentName: string | null;
  description: string;
  requirements: string | null;
  employmentType: string;
  location: string | null;
  deadline: string | null;
  positions: number;
  salaryMin: string | null;
  salaryMax: string | null;
  showSalary: boolean;
  questions: JobQuestion[];
  status: 'draft' | 'open' | 'closed';
  publicUrl: string;
  applications: number;
  shortlisted: number;
  hired: number;
}

export interface ApplicationRow {
  id: string;
  jobId: string;
  jobTitle: string;
  fullName: string;
  email: string;
  phone: string;
  status: ApplicationStatus;
  rating: number | null;
  submittedAt: string;
  hasCv: boolean;
  nextInterview: string | null;
  employeeId: string | null;
}

export interface PanelMember {
  userId: string;
  name: string;
  rating: number | null;
  recommendation: string | null;
  feedback: string | null;
  submittedAt: string | null;
}
export interface Interview {
  id: string;
  scheduledAt: string;
  durationMinutes: number;
  mode: 'in_person' | 'phone' | 'video';
  location: string | null;
  status: 'scheduled' | 'completed' | 'cancelled';
  notes: string | null;
  panel: PanelMember[];
}

export interface Application {
  id: string;
  jobId: string;
  jobTitle: string;
  jobDepartmentId: string | null;
  jobEmploymentType: string;
  fullName: string;
  email: string;
  phone: string;
  address: string;
  education: string;
  experience: string;
  coverLetter: string | null;
  answers: Array<{ question: string; answer: string }>;
  status: ApplicationStatus;
  rating: number | null;
  notes: string | null;
  submittedAt: string;
  employeeId: string | null;
  documents: Array<{
    id: string;
    kind: 'cv' | 'supporting';
    type: string;
    fileName: string;
    mime: string;
    size: number;
    scanStatus: string;
  }>;
  history: Array<{
    from: string | null;
    to: string | null;
    note: string | null;
    at: string;
    by: string | null;
  }>;
  interviews: Interview[];
}

// ----------------------------------------------------------------------------------------------- performance

export type Stage =
  | 'self_review'
  | 'manager_review'
  | 'hr_review'
  | 'final_approval'
  | 'acknowledgement'
  | 'completed';
export const APPRAISAL_STAGE_LABEL: Record<Stage, string> = {
  self_review: 'Self-appraisal',
  manager_review: 'Line manager review',
  hr_review: 'HR review',
  final_approval: 'Final approval',
  acknowledgement: 'Employee acknowledgement',
  completed: 'Completed',
};
export const APPRAISAL_STAGE_TONE: Record<Stage, 'info' | 'warning' | 'success' | 'neutral'> = {
  self_review: 'info',
  manager_review: 'warning',
  hr_review: 'warning',
  final_approval: 'warning',
  acknowledgement: 'info',
  completed: 'success',
};

export interface Criterion {
  key: string;
  name: string;
  description: string | null;
  weight: number;
}
export interface Template {
  id: string;
  name: string;
  description: string | null;
  departmentId: string | null;
  departmentName: string | null;
  designationId: string | null;
  designationName: string | null;
  kpiWeight: number;
  criteria: Criterion[];
  isActive: boolean;
  cycles: number;
}
export interface Cycle {
  id: string;
  name: string;
  frequency: string;
  startDate: string;
  endDate: string;
  submissionDeadline: string;
  templateId: string;
  templateName: string | null;
  departmentIds: string[] | null;
  employeeIds: string[] | null;
  hrReview: boolean;
  finalApproverId: string | null;
  finalApproverName: string | null;
  requireAcknowledgement: boolean;
  status: 'draft' | 'active' | 'closed';
  appraisals: number;
  completed: number;
}
export interface Kpi {
  id: string;
  employeeId: string;
  employeeName: string | null;
  cycleId: string | null;
  cycleName: string | null;
  name: string;
  description: string | null;
  kind: 'numeric' | 'milestone' | 'rating';
  target: number;
  actual: number | null;
  verifiedActual: number | null;
  unit: string | null;
  higherIsBetter: boolean;
  weight: number;
  achievement: number | null;
  startDate: string | null;
  deadline: string | null;
  employeeComment: string | null;
  supervisorComment: string | null;
}
export interface AppraisalRow {
  id: string;
  cycleId: string;
  cycleName: string;
  deadline: string;
  employeeId: string;
  employeeName: string;
  staffNo: string;
  department: string | null;
  branch: string | null;
  reviewer: string | null;
  stage: Stage;
  stageLabel: string;
  returned: boolean;
  overdue: boolean;
  score: number | null;
  rating: string | null;
  completedAt: string | null;
}
export interface Plan {
  id: string;
  employeeId: string;
  employeeName: string | null;
  appraisalId: string | null;
  kind: 'pip' | 'development';
  gaps: string;
  improvements: string;
  training: string | null;
  outcomes: string;
  supervisorUserId: string | null;
  supervisorName: string | null;
  deadline: string;
  reviewDates: string[];
  status: 'open' | 'in_progress' | 'completed' | 'cancelled';
  progressNote: string | null;
  nextReview: string | null;
}
export interface Recommendation {
  id: string;
  appraisalId: string;
  employeeId: string;
  employeeName: string | null;
  kind: string;
  details: string;
  status: 'proposed' | 'approved' | 'rejected';
  proposedBy: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}
export const RECOMMENDATION_LABEL: Record<string, string> = {
  promotion: 'Promotion',
  salary_review: 'Salary review',
  bonus: 'Performance bonus',
  recognition: 'Recognition and reward',
  training: 'Training and development',
  confirmation: 'Confirmation of employment',
  pip: 'Performance improvement plan',
  reassignment: 'Reassignment',
};
export type Rating = { rating: number | null; comment: string | null };
export interface Appraisal {
  id: string;
  cycle: {
    id: string;
    name: string;
    status: string;
    startDate: string;
    endDate: string;
    deadline: string;
    flow: { hrReview: boolean; finalApprover: boolean; acknowledgement: boolean };
    finalApproverName: string | null;
  };
  employee: {
    id: string;
    name: string;
    staffNo: string;
    department: string | null;
    designation: string | null;
  };
  reviewer: { id: string; name: string } | null;
  stage: Stage;
  stageLabel: string;
  nextStageLabel: string | null;
  returned: boolean;
  overdue: boolean;
  criteria: Criterion[];
  kpiWeight: number;
  self: {
    ratings: Record<string, Rating>;
    summary: {
      achievements?: string | null;
      challenges?: string | null;
      improvementAreas?: string | null;
      trainingRequests?: string | null;
    };
    submittedAt: string | null;
  } | null;
  manager: {
    ratings: Record<string, Rating>;
    comments: string | null;
    recommendation: string | null;
    submittedAt: string | null;
  } | null;
  hrComments: string | null;
  finalComments: string | null;
  score: number | null;
  rating: string | null;
  breakdown: { kpi: number | null; criteria: number | null } | null;
  kpis: Kpi[];
  history: Array<{
    action: string;
    from: string | null;
    to: string | null;
    comment: string | null;
    at: string;
    by: string | null;
  }>;
  plans: Plan[];
  recommendations: Recommendation[];
  seat: { hr: boolean; approver: boolean; self: boolean; reviewer: boolean };
  can: {
    editSelf: boolean;
    editManager: boolean;
    actions: Array<'submit' | 'return' | 'approve' | 'acknowledge'>;
    recommend: boolean;
    plan: boolean;
    setReviewer: boolean;
  };
  completedAt: string | null;
}

/** "₦1,000,000" style for KPI figures that are money, otherwise the number and its unit. */
export function kpiFigure(v: number | null, unit: string | null): string {
  if (v === null || v === undefined) return '—';
  const n = v.toLocaleString('en-NG', { maximumFractionDigits: 2 });
  if (unit && /^(ngn|₦|naira)$/i.test(unit.trim())) return `₦${n}`;
  return unit ? `${n} ${unit}` : n;
}
