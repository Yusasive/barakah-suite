import { parseCsv } from '../accounting/banking.logic.js';

export const HR_IMPORT_MAX_ROWS = 500;

type EmpField =
  | 'staffNo'
  | 'fullName'
  | 'email'
  | 'phone'
  | 'gender'
  | 'department'
  | 'designation'
  | 'employmentType'
  | 'hireDate'
  | 'address';

const EMP_ALIASES: Record<EmpField, string[]> = {
  staffNo: ['staffno', 'staffnumber', 'employeeid', 'empno', 'code', 'id'],
  fullName: ['fullname', 'name', 'employeename', 'staffname'],
  email: ['email', 'emailaddress', 'mail'],
  phone: ['phone', 'phonenumber', 'mobile', 'tel'],
  gender: ['gender', 'sex'],
  department: ['department', 'dept'],
  designation: ['designation', 'role', 'title', 'jobtitle', 'position'],
  employmentType: ['employmenttype', 'type', 'contracttype'],
  hireDate: ['hiredate', 'startdate', 'datejoined', 'joined'],
  address: ['address', 'location'],
};

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface EmployeeImportRow {
  line: number;
  staffNo: string;
  fullName: string;
  status: 'ok' | 'invalid' | 'duplicate';
  reason?: string;
  data?: {
    staffNo: string;
    fullName: string;
    email?: string;
    phone?: string;
    gender?: 'male' | 'female' | 'other';
    departmentName?: string;
    designationName?: string;
    employmentType: 'full_time' | 'part_time' | 'contract';
    hireDate: string;
    address?: string;
  };
}

export function readEmployeesCsv(
  text: string,
  defaultHireDate: string,
): { rows: EmployeeImportRow[]; ignoredColumns: string[] } {
  const table = parseCsv(text);
  if (table.length < 2)
    throw new RangeError('The file needs a header row and at least one employee row');

  const head = table[0]!.map(norm);
  const col = {} as Record<EmpField, number>;
  for (const f of Object.keys(EMP_ALIASES) as EmpField[]) {
    col[f] = head.findIndex((h) => EMP_ALIASES[f].includes(h));
  }
  if (col.staffNo < 0 || col.fullName < 0) {
    throw new RangeError(
      'The CSV must include "Staff No" and "Full Name" columns in the first row',
    );
  }

  const used = new Set(Object.values(col));
  const ignoredColumns = table[0]!.filter((_, i) => !used.has(i) && table[0]![i]!.trim() !== '');
  const body = table.slice(1);
  if (body.length > HR_IMPORT_MAX_ROWS) {
    throw new RangeError(
      `The file has ${body.length} rows. Import up to ${HR_IMPORT_MAX_ROWS} employees at a time`,
    );
  }

  const seenStaffNos = new Set<string>();

  const rows = body.map((cells, i): EmployeeImportRow => {
    const line = i + 2;
    const get = (f: EmpField) => (col[f] >= 0 ? (cells[col[f]] ?? '').trim() : '');
    const staffNo = get('staffNo');
    const fullName = get('fullName');

    if (!staffNo || staffNo.length > 40) {
      return {
        line,
        staffNo,
        fullName,
        status: 'invalid',
        reason: 'Staff number is required (max 40 chars)',
      };
    }
    if (fullName.length < 2 || fullName.length > 160) {
      return {
        line,
        staffNo,
        fullName,
        status: 'invalid',
        reason: 'Full name must be 2 to 160 characters',
      };
    }

    const email = get('email').toLowerCase() || undefined;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { line, staffNo, fullName, status: 'invalid', reason: `Invalid email "${email}"` };
    }

    const rawGender = get('gender').toLowerCase();
    let gender: 'male' | 'female' | 'other' | undefined;
    if (rawGender) {
      if (rawGender === 'm' || rawGender === 'male') gender = 'male';
      else if (rawGender === 'f' || rawGender === 'female') gender = 'female';
      else if (rawGender === 'other') gender = 'other';
      else
        return {
          line,
          staffNo,
          fullName,
          status: 'invalid',
          reason: `Unknown gender "${get('gender')}" (use male, female, or other)`,
        };
    }

    const rawEmpType = get('employmentType')
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
    let employmentType: 'full_time' | 'part_time' | 'contract' = 'full_time';
    if (rawEmpType) {
      if (rawEmpType === 'full_time' || rawEmpType === 'fulltime') employmentType = 'full_time';
      else if (rawEmpType === 'part_time' || rawEmpType === 'parttime')
        employmentType = 'part_time';
      else if (rawEmpType === 'contract' || rawEmpType === 'contractor')
        employmentType = 'contract';
      else
        return {
          line,
          staffNo,
          fullName,
          status: 'invalid',
          reason: `Unknown employment type "${get('employmentType')}"`,
        };
    }

    const hireDate = get('hireDate') || defaultHireDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(hireDate)) {
      return {
        line,
        staffNo,
        fullName,
        status: 'invalid',
        reason: `Hire date "${hireDate}" must be YYYY-MM-DD`,
      };
    }

    const key = staffNo.toLowerCase();
    const dup = seenStaffNos.has(key) ? 'Duplicate staff number earlier in the file' : undefined;
    seenStaffNos.add(key);

    const data = {
      staffNo,
      fullName,
      email,
      phone: get('phone') || undefined,
      gender,
      departmentName: get('department') || undefined,
      designationName: get('designation') || undefined,
      employmentType,
      hireDate,
      address: get('address') || undefined,
    };

    return dup
      ? { line, staffNo, fullName, status: 'duplicate', reason: dup, data }
      : { line, staffNo, fullName, status: 'ok', data };
  });

  return { rows, ignoredColumns };
}

type AttField = 'staffNo' | 'workDate' | 'status' | 'clockIn' | 'clockOut' | 'note';
const ATT_ALIASES: Record<AttField, string[]> = {
  staffNo: ['staffno', 'staffnumber', 'employeeid', 'empno', 'code'],
  workDate: ['date', 'workdate', 'day'],
  status: ['status', 'attendance'],
  clockIn: ['clockin', 'timein', 'in', 'checkin'],
  clockOut: ['clockout', 'timeout', 'out', 'checkout'],
  note: ['note', 'notes', 'reason', 'comment'],
};

export interface AttendanceImportRow {
  line: number;
  staffNo: string;
  workDate: string;
  status: 'ok' | 'invalid';
  reason?: string;
  data?: {
    staffNo: string;
    workDate: string;
    status?: 'present' | 'late' | 'absent' | 'half_day' | 'on_leave';
    clockIn?: string;
    clockOut?: string;
    note?: string;
  };
}

const VALID_ATT_STATUS = new Set(['present', 'late', 'absent', 'half_day', 'on_leave']);

/** Parses a bulk attendance CSV (Staff No, Date, Status, Clock In HH:MM, Clock Out HH:MM, Note). */
export function readAttendanceCsv(text: string): {
  rows: AttendanceImportRow[];
  ignoredColumns: string[];
} {
  const table = parseCsv(text);
  if (table.length < 2)
    throw new RangeError('The file needs a header row and at least one attendance row');
  const head = table[0]!.map(norm);
  const col = {} as Record<AttField, number>;
  for (const f of Object.keys(ATT_ALIASES) as AttField[]) {
    col[f] = head.findIndex((h) => ATT_ALIASES[f].includes(h));
  }
  if (col.staffNo < 0 || col.workDate < 0) {
    throw new RangeError('The CSV must include "Staff No" and "Date" columns in the first row');
  }
  const used = new Set(Object.values(col));
  const ignoredColumns = table[0]!.filter((_, i) => !used.has(i) && table[0]![i]!.trim() !== '');
  const body = table.slice(1);
  if (body.length > HR_IMPORT_MAX_ROWS) {
    throw new RangeError(
      `The file has ${body.length} rows. Import up to ${HR_IMPORT_MAX_ROWS} rows at a time`,
    );
  }

  const toWatIso = (d: string, hm: string): string | null => {
    if (!hm) return null;
    if (/^\d{4}-\d{2}-\d{2}T/.test(hm)) return hm;
    if (!/^\d{1,2}:\d{2}$/.test(hm)) return null;
    const [h, m] = hm.split(':').map((x) => x.padStart(2, '0'));
    return `${d}T${h}:${m}:00+01:00`;
  };

  const rows = body.map((cells, i): AttendanceImportRow => {
    const line = i + 2;
    const get = (f: AttField) => (col[f] >= 0 ? (cells[col[f]] ?? '').trim() : '');
    const staffNo = get('staffNo');
    const workDate = get('workDate');
    if (!staffNo)
      return { line, staffNo, workDate, status: 'invalid', reason: 'Staff No is required' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) {
      return {
        line,
        staffNo,
        workDate,
        status: 'invalid',
        reason: `Date "${workDate}" must be YYYY-MM-DD`,
      };
    }
    const rawStatus = get('status')
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
    if (rawStatus && !VALID_ATT_STATUS.has(rawStatus)) {
      return {
        line,
        staffNo,
        workDate,
        status: 'invalid',
        reason: `Unknown status "${get('status')}" (use present, late, absent, half_day, or on_leave)`,
      };
    }
    const rawIn = get('clockIn');
    const rawOut = get('clockOut');
    const clockIn = rawIn ? toWatIso(workDate, rawIn) : undefined;
    if (rawIn && !clockIn) {
      return {
        line,
        staffNo,
        workDate,
        status: 'invalid',
        reason: `Invalid clock-in "${rawIn}" (use HH:MM)`,
      };
    }
    const clockOut = rawOut ? toWatIso(workDate, rawOut) : undefined;
    if (rawOut && !clockOut) {
      return {
        line,
        staffNo,
        workDate,
        status: 'invalid',
        reason: `Invalid clock-out "${rawOut}" (use HH:MM)`,
      };
    }
    return {
      line,
      staffNo,
      workDate,
      status: 'ok',
      data: {
        staffNo,
        workDate,
        status: (rawStatus || undefined) as
          | 'present'
          | 'late'
          | 'absent'
          | 'half_day'
          | 'on_leave'
          | undefined,
        clockIn: clockIn ?? undefined,
        clockOut: clockOut ?? undefined,
        note: get('note') || undefined,
      },
    };
  });
  return { rows, ignoredColumns };
}
