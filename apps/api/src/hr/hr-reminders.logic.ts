export function daysUntil(today: string, date: string): number {
  return Math.round(
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
  );
}

export type DeadlineReminder = 'due_3' | 'due_1' | 'overdue';

export function deadlineReminder(today: string, deadline: string): DeadlineReminder | null {
  const d = daysUntil(today, deadline);
  if (d === 2 || d === 3) return 'due_3';
  if (d === 0 || d === 1) return 'due_1';
  if (d <= -1 && d >= -14) return 'overdue';
  return null;
}

export type ReviewReminder = 'review_soon' | 'review_today';

export function reviewReminder(today: string, reviewDate: string): ReviewReminder | null {
  const d = daysUntil(today, reviewDate);
  if (d === 1 || d === 2) return 'review_soon';
  if (d === 0 || d === -1) return 'review_today';
  return null;
}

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
