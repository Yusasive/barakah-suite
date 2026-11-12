export const CATEGORY: Record<string, string> = {
  approvals: 'Approvals',
  security: 'Security',
  billing: 'Billing',
  invoices: 'Invoices',
  reminders: 'Reminders',
  system: 'System',
};
export const ICON: Record<string, string> = {
  approvals: 'circle-check',
  security: 'shield-check',
  billing: 'credit-card',
  invoices: 'file-text',
  reminders: 'clock',
  system: 'settings',
};
export const TONE: Record<string, string> = {
  approvals: 'green',
  security: 'blue',
  billing: 'gold',
  invoices: 'green',
  reminders: 'gold',
  system: 'grey',
};
export const lagosDay = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(d);

/** "Just now", "5 min ago", "3 h ago", then the clock time for earlier today is enough: the day is the group heading. */
export function ago(iso: string): string {
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  return d.toLocaleTimeString('en-NG', { timeStyle: 'short', timeZone: 'Africa/Lagos' });
}

export function dayHeading(iso: string): string {
  const day = lagosDay(new Date(iso));
  const now = new Date();
  if (day === lagosDay(now)) return 'Today';
  if (day === lagosDay(new Date(now.getTime() - 86_400_000))) return 'Yesterday';
  return new Date(iso).toLocaleDateString('en-NG', {
    dateStyle: 'medium',
    timeZone: 'Africa/Lagos',
  });
}
