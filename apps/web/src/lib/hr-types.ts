export interface Department {
  id: string;
  code: string | null;
  name: string;
  description: string | null;
  isActive: boolean;
  headcount: number;
}

export interface Designation {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  headcount: number;
}

export interface Shift {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  graceMinutes: number;
  workingDays: number[];
  isDefault: boolean;
  isActive: boolean;
}

export interface Employee {
  id: string;
  staffNo: string;
  userId: string | null;
  fullName: string;
  gender: string | null;
  dateOfBirth: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  nextOfKinName: string | null;
  nextOfKinPhone: string | null;
  departmentId: string | null;
  departmentName: string | null;
  designationId: string | null;
  designationName: string | null;
  branchId: string | null;
  branchName: string | null;
  managerId: string | null;
  managerName: string | null;
  shiftId: string | null;
  shiftName: string | null;
  employmentType: 'full_time' | 'part_time' | 'contract';
  status: 'onboarding' | 'active' | 'on_leave' | 'suspended' | 'exited';
  hireDate: string;
  exitDate: string | null;
  bankName: string | null;
  bankAccountName: string | null;
  bankAccountMasked: string | null;
}

export interface LeaveType {
  id: string;
  name: string;
  daysPerYear: number;
  isPaid: boolean;
  carryOverMax: number;
  isActive: boolean;
}

export interface LeaveRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  staffNo: string;
  departmentName: string | null;
  leaveTypeId: string;
  leaveTypeName: string;
  isPaid: boolean;
  startDate: string;
  endDate: string;
  days: number;
  reason: string | null;
  status: string;
  decisionNote: string | null;
  decidedByName: string | null;
  /** The line manager's step: pending, approved, rejected, skipped (HR decided first), or null when there was none. */
  managerStatus: 'pending' | 'approved' | 'rejected' | 'skipped' | null;
  managerName: string | null;
  managerNote: string | null;
  overlapsApproved: boolean;
}

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  staffNo: string;
  departmentName: string | null;
  workDate: string;
  clockIn: string | null;
  clockOut: string | null;
  status: string;
  lateMinutes: number;
  overtimeMinutes: number;
  workedMinutes: number;
  source: string;
  note: string | null;
}
