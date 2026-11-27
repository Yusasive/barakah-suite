/**
 * When HR reminders fall due. Pure, so the rules are tested on their own. Dates are Lagos calendar days (YYYY-MM-DD).
 *
 * Each rule is a window rather than one exact day: on the free plan the API sleeps when nobody uses it, so the job may not run
 * on the day itself. Whatever falls due while it slept is sent when it wakes, and the reminders table makes sure each one goes
 * once. A window that has passed entirely is let go: a "3 days to go" notice is useless on the deadline day.
 */

/** Whole days from `today` to `date`: 0 is today, 1 tomorrow, -1 yesterday. */
export function daysUntil(today: string, date: string): number {
  return Math.round(
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
  );
}

export type DeadlineReminder = 'due_3' | 'due_1' | 'overdue';

/**
 * An appraisal deadline: 3 days before (sent when 2 or 3 days remain), 1 day before (sent on the last day or the day before),
 * and once the day after it is missed (sent up to two weeks late, never later).
 */
export function deadlineReminder(today: string, deadline: string): DeadlineReminder | null {
  const d = daysUntil(today, deadline);
  if (d === 2 || d === 3) return 'due_3';
  if (d === 0 || d === 1) return 'due_1';
  if (d <= -1 && d >= -14) return 'overdue';
  return null;
}

export type ReviewReminder = 'review_soon' | 'review_today';

/** A plan's review date: 2 days before (sent 1 or 2 days ahead), and on the day (sent on the day or a day late). */
export function reviewReminder(today: string, reviewDate: string): ReviewReminder | null {
  const d = daysUntil(today, reviewDate);
  if (d === 1 || d === 2) return 'review_soon';
  if (d === 0 || d === -1) return 'review_today';
  return null;
}

/** A KPI with nothing recorded yet: once, in the 3 days up to its deadline (deadline day included). */
export function kpiReminder(today: string, deadline: string, recorded: boolean): 'kpi_due' | null {
  if (recorded) return null;
  const d = daysUntil(today, deadline);
  return d >= 0 && d <= 3 ? 'kpi_due' : null;
}

export const dueText = (r: DeadlineReminder, deadline: string, label: string) =>
  r === 'due_3'
    ? `${label} is due on ${deadline}, in a few days.`
    : r === 'due_1'
      ? `${label} is due on ${deadline}. That is tomorrow or today.`
      : `${label} was due on ${deadline} and is overdue.`;
