import { z } from 'zod';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour)');
const text = (max: number) => z.string().trim().max(max);
const optText = (max: number) => text(max).optional();

export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract'] as const;
export const EMPLOYEE_STATUSES = [
  'onboarding',
  'active',
  'on_leave',
  'suspended',
  'exited',
] as const;
export const LEAVE_STATUSES = ['draft', 'pending', 'approved', 'rejected', 'cancelled'] as const;
export const ATTENDANCE_STATUSES = ['present', 'late', 'absent', 'half_day', 'on_leave'] as const;

export const departmentSchema = z
  .object({
    code: optText(20),
    name: text(120).min(2),
    description: optText(300),
  })
  .strict();

export const updateDepartmentSchema = departmentSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .strict();

export const designationSchema = z
  .object({
    name: text(120).min(2),
    description: optText(300),
  })
  .strict();

export const updateDesignationSchema = designationSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .strict();

export const shiftSchema = z
  .object({
    name: text(80).min(2),
    startTime: time,
    endTime: time,
    graceMinutes: z.number().int().min(0).max(180).optional(),
    workingDays: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional(),
    isDefault: z.boolean().optional(),
  })
  .strict();

export const updateShiftSchema = shiftSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .strict();

export const employeeSchema = z
  .object({
    staffNo: text(40).min(1),
    fullName: text(160).min(2),
    userId: z.string().uuid().nullable().optional(),
    gender: z.enum(['male', 'female', 'other']).nullable().optional(),
    dateOfBirth: date.nullable().optional(),
    phone: optText(40),
    email: z.string().trim().toLowerCase().email().max(254).nullable().optional(),
    address: optText(400),
    nextOfKinName: optText(120),
    nextOfKinPhone: optText(40),
    departmentId: z.string().uuid().nullable().optional(),
    designationId: z.string().uuid().nullable().optional(),
    branchId: z.string().uuid().nullable().optional(),
    managerId: z.string().uuid().nullable().optional(),
    shiftId: z.string().uuid().nullable().optional(),
    employmentType: z.enum(EMPLOYMENT_TYPES).optional(),
    status: z.enum(EMPLOYEE_STATUSES).optional(),
    hireDate: date,
    exitDate: date.nullable().optional(),
    bankName: optText(120),
    bankAccountName: optText(160),
    bankAccountNo: optText(30),
  })
  .strict();

export const updateEmployeeSchema = employeeSchema.partial().strict();

export const leaveTypeSchema = z
  .object({
    name: text(80).min(2),
    daysPerYear: z.number().min(0).max(365),
    isPaid: z.boolean().optional(),
    carryOverMax: z.number().min(0).max(365).optional(),
  })
  .strict();

export const updateLeaveTypeSchema = leaveTypeSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .strict();

/** The leave request fields without the date-order rule, for schemas that build on it (e.g. self-service leave). */
export const leaveRequestBase = z
  .object({
    employeeId: z.string().uuid(),
    leaveTypeId: z.string().uuid(),
    startDate: date,
    endDate: date,

    days: z.number().positive().max(365).optional(),
    reason: optText(500),
  })
  .strict();
export const endNotBeforeStart: [
  (v: { startDate: string; endDate: string }) => boolean,
  { message: string; path: string[] },
] = [
  (v) => v.endDate >= v.startDate,
  { message: 'End date must be on or after start date', path: ['endDate'] },
];
export const leaveRequestSchema = leaveRequestBase.refine(...endNotBeforeStart);

export const leaveDecisionSchema = z
  .object({
    note: optText(500),
  })
  .strict();

export const attendanceSchema = z
  .object({
    employeeId: z.string().uuid(),
    workDate: date,
    status: z.enum(ATTENDANCE_STATUSES).optional(),
    clockIn: z.string().datetime().nullable().optional(),
    clockOut: z.string().datetime().nullable().optional(),
    note: optText(300),
  })
  .strict();

export const clockActionSchema = z
  .object({
    employeeId: z.string().uuid().optional(),
    note: optText(300),
  })
  .strict();

export const hrImportSchema = z
  .object({
    csv: z.string().min(1).max(500_000),
    commit: z.boolean(),
  })
  .strict();
