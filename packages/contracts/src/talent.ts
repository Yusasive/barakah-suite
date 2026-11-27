import { z } from 'zod';

/** Recruitment (vacancies, applications, interviews) and performance (appraisals, KPIs, plans) under HR. */

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const text = (max: number) => z.string().trim().max(max);
const optText = (max: number) => text(max).optional();
const nullText = (max: number) => text(max).nullable().optional();
const kobo = z.string().regex(/^\d{1,15}$/, 'Amount in kobo, digits only');
const id = z.string().uuid();

// =============================================================================================== recruitment

export const JOB_EMPLOYMENT_TYPES = [
  'full_time',
  'part_time',
  'contract',
  'internship',
  'temporary',
] as const;
export const JOB_STATUSES = ['draft', 'open', 'closed'] as const;

/** The stages an applicant moves through, in order. Rejected and withdrawn end it at any point. */
export const APPLICATION_STATUSES = [
  'received',
  'under_review',
  'shortlisted',
  'interview_scheduled',
  'interview_completed',
  'offer_extended',
  'hired',
  'rejected',
  'withdrawn',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** A question the company adds to its application form. */
export const jobQuestionSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{1,40}$/),
    label: text(300).min(2),
    type: z.enum(['text', 'long_text', 'yes_no', 'number']),
    required: z.boolean(),
  })
  .strict();

export const jobOpeningSchema = z
  .object({
    title: text(160).min(2),
    departmentId: id.nullable().optional(),
    description: text(8000).min(10),
    requirements: nullText(8000),
    employmentType: z.enum(JOB_EMPLOYMENT_TYPES),
    location: nullText(200),
    deadline: date.nullable().optional(),
    positions: z.number().int().min(1).max(500),
    salaryMin: kobo.nullable().optional(),
    salaryMax: kobo.nullable().optional(),
    /** Whether applicants see the salary range on the public page. */
    showSalary: z.boolean().optional(),
    questions: z.array(jobQuestionSchema).max(20).optional(),
  })
  .strict()
  .refine((v) => !v.salaryMin || !v.salaryMax || BigInt(v.salaryMax) >= BigInt(v.salaryMin), {
    message: 'The top of the salary range cannot be below the bottom',
    path: ['salaryMax'],
  });
export const updateJobOpeningSchema = z
  .object({
    title: text(160).min(2).optional(),
    departmentId: id.nullable().optional(),
    description: text(8000).min(10).optional(),
    requirements: nullText(8000),
    employmentType: z.enum(JOB_EMPLOYMENT_TYPES).optional(),
    location: nullText(200),
    deadline: date.nullable().optional(),
    positions: z.number().int().min(1).max(500).optional(),
    salaryMin: kobo.nullable().optional(),
    salaryMax: kobo.nullable().optional(),
    showSalary: z.boolean().optional(),
    questions: z.array(jobQuestionSchema).max(20).optional(),
    status: z.enum(JOB_STATUSES).optional(),
  })
  .strict();

/** What an applicant sends from the public page. Files follow, one by one, before the application is submitted. */
export const publicApplicationSchema = z
  .object({
    fullName: text(160).min(2),
    email: z.string().trim().toLowerCase().email().max(254),
    phone: text(40).min(5),
    address: text(400).min(3),
    education: text(4000).min(2),
    experience: text(6000).min(2),
    coverLetter: optText(8000),
    answers: z.record(z.string().max(40), z.string().max(4000)).optional(),
    /** A hidden field people do not fill: bots do. */
    website: z.string().max(200).optional(),
  })
  .strict();

export const applicationFileSchema = z
  .object({
    kind: z.enum(['cv', 'supporting']),
    name: text(200).min(1),
    dataBase64: z.string().min(4).max(7_200_000),
  })
  .strict();

export const applicationStatusSchema = z
  .object({
    status: z.enum(APPLICATION_STATUSES),
    note: optText(1000),
    /** Tell the applicant by e-mail. */
    notify: z.boolean().optional(),
  })
  .strict();

export const applicationNoteSchema = z
  .object({ rating: z.number().int().min(1).max(5).nullable().optional(), notes: nullText(4000) })
  .strict();

export const interviewSchema = z
  .object({
    scheduledAt: z.string().datetime({ offset: true }),
    durationMinutes: z.number().int().min(10).max(600),
    mode: z.enum(['in_person', 'phone', 'video']),
    location: nullText(400),
    interviewerIds: z.array(id).min(1).max(10),
    notes: nullText(2000),
    notifyApplicant: z.boolean().optional(),
  })
  .strict();
export const updateInterviewSchema = z
  .object({
    scheduledAt: z.string().datetime({ offset: true }).optional(),
    durationMinutes: z.number().int().min(10).max(600).optional(),
    mode: z.enum(['in_person', 'phone', 'video']).optional(),
    location: nullText(400),
    status: z.enum(['scheduled', 'completed', 'cancelled']).optional(),
    notes: nullText(2000),
    notifyApplicant: z.boolean().optional(),
  })
  .strict();

export const interviewFeedbackSchema = z
  .object({
    rating: z.number().int().min(1).max(5),
    recommendation: z.enum(['hire', 'maybe', 'no_hire']),
    feedback: text(4000).min(2),
  })
  .strict();

/** What HR adds when a hired applicant becomes an employee. Everything the applicant gave is carried over. */
export const hireApplicantSchema = z
  .object({
    staffNo: optText(40),
    departmentId: id.nullable().optional(),
    designationId: id.nullable().optional(),
    branchId: id.nullable().optional(),
    managerId: id.nullable().optional(),
    employmentType: z.enum(['full_time', 'part_time', 'contract']),
    hireDate: date,
  })
  .strict();

// =============================================================================================== performance

export const APPRAISAL_FREQUENCIES = ['monthly', 'quarterly', 'biannual', 'annual'] as const;
export const CYCLE_STATUSES = ['draft', 'active', 'closed'] as const;
export const APPRAISAL_STAGES = [
  'self_review',
  'manager_review',
  'hr_review',
  'final_approval',
  'acknowledgement',
  'completed',
] as const;
export type AppraisalStage = (typeof APPRAISAL_STAGES)[number];

export const criterionSchema = z
  .object({
    key: z.string().regex(/^[a-z0-9_]{1,40}$/),
    name: text(120).min(2),
    description: nullText(500),
    weight: z.number().min(0).max(100),
  })
  .strict();

export const appraisalTemplateSchema = z
  .object({
    name: text(120).min(2),
    description: nullText(1000),
    departmentId: id.nullable().optional(),
    designationId: id.nullable().optional(),
    /** Share of the overall score that comes from KPIs; the rest comes from the criteria. */
    kpiWeight: z.number().int().min(0).max(100),
    criteria: z.array(criterionSchema).max(30),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.criteria.length === 0 || v.criteria.reduce((t, c) => t + c.weight, 0) === 100, {
    message: 'The criteria weights must add up to 100',
    path: ['criteria'],
  })
  .refine((v) => new Set(v.criteria.map((c) => c.key)).size === v.criteria.length, {
    message: 'Two criteria have the same key',
    path: ['criteria'],
  });

export const appraisalCycleSchema = z
  .object({
    name: text(120).min(2),
    frequency: z.enum(APPRAISAL_FREQUENCIES),
    startDate: date,
    endDate: date,
    submissionDeadline: date,
    templateId: id,
    /** Blank: every department. */
    departmentIds: z.array(id).max(200).nullable().optional(),
    /** Blank: everyone in the chosen departments. */
    employeeIds: z.array(id).max(2000).nullable().optional(),
    /** HR checks each appraisal after the line manager. */
    hrReview: z.boolean(),
    /** A final approver signs off after HR (or the manager, without HR). */
    finalApproverId: id.nullable().optional(),
    /** The employee confirms they have seen the result. */
    requireAcknowledgement: z.boolean(),
  })
  .strict()
  .refine((v) => v.endDate >= v.startDate, {
    message: 'The end date must be on or after the start date',
    path: ['endDate'],
  });
export const updateCycleSchema = z
  .object({
    name: text(120).min(2).optional(),
    startDate: date.optional(),
    endDate: date.optional(),
    submissionDeadline: date.optional(),
    hrReview: z.boolean().optional(),
    finalApproverId: id.nullable().optional(),
    requireAcknowledgement: z.boolean().optional(),
    status: z.enum(CYCLE_STATUSES).optional(),
  })
  .strict();

export const KPI_KINDS = ['numeric', 'milestone', 'rating'] as const;
export const kpiSchema = z
  .object({
    /** One employee, or every active employee in a department (a copy each). */
    employeeId: id.optional(),
    departmentId: id.optional(),
    cycleId: id.nullable().optional(),
    name: text(160).min(2),
    description: nullText(1000),
    kind: z.enum(KPI_KINDS),
    /** Numeric KPIs: the target. Milestones: 1. Ratings: 5. */
    target: z.number().positive().max(1e15),
    unit: nullText(40),
    /** False for things to keep low, such as complaints or late deliveries. */
    higherIsBetter: z.boolean().optional(),
    weight: z.number().min(0).max(100),
    startDate: date.nullable().optional(),
    deadline: date.nullable().optional(),
  })
  .strict()
  .refine((v) => Boolean(v.employeeId) !== Boolean(v.departmentId), {
    message: 'Choose an employee or a department',
    path: ['employeeId'],
  });
export const updateKpiSchema = z
  .object({
    name: text(160).min(2).optional(),
    description: nullText(1000),
    target: z.number().positive().max(1e15).optional(),
    unit: nullText(40),
    higherIsBetter: z.boolean().optional(),
    weight: z.number().min(0).max(100).optional(),
    startDate: date.nullable().optional(),
    deadline: date.nullable().optional(),
    supervisorComment: nullText(2000),
    /** The supervisor's verified figure, when it differs from the employee's. */
    verifiedActual: z.number().min(0).max(1e15).nullable().optional(),
  })
  .strict();
export const kpiProgressSchema = z
  .object({
    actual: z.number().min(0).max(1e15),
    employeeComment: nullText(2000),
  })
  .strict();

const ratingEntry = z
  .object({ rating: z.number().int().min(1).max(5).nullable(), comment: nullText(2000) })
  .strict();

export const selfAppraisalSchema = z
  .object({
    ratings: z.record(z.string().max(40), ratingEntry).optional(),
    achievements: nullText(4000),
    challenges: nullText(4000),
    improvementAreas: nullText(4000),
    trainingRequests: nullText(4000),
  })
  .strict();

export const managerAppraisalSchema = z
  .object({
    ratings: z.record(z.string().max(40), ratingEntry).optional(),
    comments: nullText(4000),
    recommendation: nullText(4000),
  })
  .strict();

export const appraisalActionSchema = z
  .object({
    action: z.enum(['submit', 'return', 'approve', 'acknowledge']),
    comment: optText(2000),
  })
  .strict();

export const reviewerSchema = z.object({ reviewerUserId: id.nullable() }).strict();

export const ratingBandSchema = z
  .object({ min: z.number().min(0).max(100), label: text(60).min(2) })
  .strict();
export const ratingBandsSchema = z
  .object({ bands: z.array(ratingBandSchema).min(2).max(10) })
  .strict()
  .refine((v) => v.bands.some((b) => b.min === 0), {
    message: 'One band must start at 0 so every score has a rating',
    path: ['bands'],
  })
  .refine((v) => new Set(v.bands.map((b) => b.min)).size === v.bands.length, {
    message: 'Two bands start at the same score',
    path: ['bands'],
  });

export const PLAN_STATUSES = ['open', 'in_progress', 'completed', 'cancelled'] as const;
export const improvementPlanSchema = z
  .object({
    employeeId: id,
    appraisalId: id.nullable().optional(),
    kind: z.enum(['pip', 'development']),
    gaps: text(4000).min(2),
    improvements: text(4000).min(2),
    training: nullText(4000),
    outcomes: text(4000).min(2),
    supervisorUserId: id.nullable().optional(),
    deadline: date,
    reviewDates: z.array(date).max(12).optional(),
  })
  .strict();
export const updatePlanSchema = z
  .object({
    gaps: text(4000).min(2).optional(),
    improvements: text(4000).min(2).optional(),
    training: nullText(4000),
    outcomes: text(4000).min(2).optional(),
    supervisorUserId: id.nullable().optional(),
    deadline: date.optional(),
    reviewDates: z.array(date).max(12).optional(),
    status: z.enum(PLAN_STATUSES).optional(),
    progressNote: nullText(4000),
  })
  .strict();

export const RECOMMENDATION_KINDS = [
  'promotion',
  'salary_review',
  'bonus',
  'recognition',
  'training',
  'confirmation',
  'pip',
  'reassignment',
] as const;
export const recommendationSchema = z
  .object({
    appraisalId: id,
    kind: z.enum(RECOMMENDATION_KINDS),
    details: text(2000).min(2),
  })
  .strict();
export const recommendationDecisionSchema = z
  .object({ decision: z.enum(['approved', 'rejected']), note: optText(1000) })
  .strict();
