import { describe, expect, it } from 'vitest';
import {
  daysUntil,
  deadlineReminder,
  kpiReminder,
  reviewReminder,
} from '../src/hr/hr-reminders.logic.js';

describe('when HR reminders are due', () => {
  it('counts calendar days, across months and years', () => {
    expect(daysUntil('2026-12-30', '2027-01-02')).toBe(3);
    expect(daysUntil('2027-03-01', '2027-02-28')).toBe(-1);
    expect(daysUntil('2027-05-05', '2027-05-05')).toBe(0);
  });

  it('reminds of an appraisal deadline three days out, one day out, and once it is missed', () => {
    const due = '2027-04-15';
    expect(deadlineReminder('2027-04-11', due)).toBeNull(); // 4 days: too early
    expect(deadlineReminder('2027-04-12', due)).toBe('due_3');
    expect(deadlineReminder('2027-04-13', due)).toBe('due_3'); // woke a day late: still the 3-day notice
    expect(deadlineReminder('2027-04-14', due)).toBe('due_1');
    expect(deadlineReminder('2027-04-15', due)).toBe('due_1');
    expect(deadlineReminder('2027-04-16', due)).toBe('overdue');
    expect(deadlineReminder('2027-04-29', due)).toBe('overdue');
    expect(deadlineReminder('2027-04-30', due)).toBeNull(); // long gone: no more nagging
  });

  it('reminds of a plan review two days before and on the day', () => {
    const on = '2027-02-10';
    expect(reviewReminder('2027-02-07', on)).toBeNull();
    expect(reviewReminder('2027-02-08', on)).toBe('review_soon');
    expect(reviewReminder('2027-02-09', on)).toBe('review_soon');
    expect(reviewReminder('2027-02-10', on)).toBe('review_today');
    expect(reviewReminder('2027-02-11', on)).toBe('review_today'); // a day late, after a quiet night
    expect(reviewReminder('2027-02-12', on)).toBeNull();
  });

  it('reminds of a KPI deadline only while nothing has been recorded', () => {
    expect(kpiReminder('2027-03-28', '2027-03-31', false)).toBe('kpi_due');
    expect(kpiReminder('2027-03-31', '2027-03-31', false)).toBe('kpi_due');
    expect(kpiReminder('2027-03-27', '2027-03-31', false)).toBeNull();
    expect(kpiReminder('2027-04-01', '2027-03-31', false)).toBeNull();
    expect(kpiReminder('2027-03-30', '2027-03-31', true)).toBeNull();
  });
});
