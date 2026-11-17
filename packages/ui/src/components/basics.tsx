import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';
import { Icon } from './icon';
import { formatNaira, type Kobo } from '../money';

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export function Alert({
  tone = 'info',
  children,
  live,
}: {
  tone?: Exclude<Tone, 'neutral'>;
  children: ReactNode;
  live?: boolean;
}) {
  return (
    <div
      className={`alert alert-${tone}`}
      role={tone === 'danger' || tone === 'warning' || live ? 'alert' : 'status'}
    >
      {children}
    </div>
  );
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

/** One list of statuses, so the badge, the filter and the data never disagree (design notes, section 3). Colour and a word, always. */
const STATUS: Record<string, [Tone, string]> = {
  draft: ['neutral', 'Draft'],
  submitted: ['info', 'Submitted'],
  open: ['info', 'Open'],
  partially_paid: ['warning', 'Partially paid'],
  paid: ['success', 'Paid'],
  overdue: ['danger', 'Overdue'],
  cancelled: ['neutral', 'Cancelled'],
  issued: ['info', 'Issued'],
  posted: ['success', 'Posted'],
  pending_approval: ['warning', 'Pending approval'],
  approved: ['success', 'Approved'],
  rejected: ['danger', 'Rejected'],
  under_review: ['info', 'Under review'],
  changes_requested: ['warning', 'Changes requested'],
  trialing: ['info', 'Trial'],
  active: ['success', 'Active'],
  past_due: ['warning', 'Past due'],
  expired: ['danger', 'Expired'],
  dispatched: ['info', 'On the way'],
  partially_delivered: ['warning', 'Partly delivered'],
  delivered: ['success', 'Delivered'],
};
export function StatusBadge({ status }: { status: string }) {
  const [tone, label] = STATUS[status] ?? ['neutral', status.replace(/_/g, ' ')];
  return <Badge tone={tone}>{label}</Badge>;
}

type Variant = 'primary' | 'secondary' | 'accent' | 'ghost' | 'danger' | 'light';
export const buttonClass = (variant: Variant = 'primary', small = false) =>
  `btn btn-${variant}${small ? ' btn-sm' : ''}`;

export function Button({
  variant = 'primary',
  small,
  loading,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  small?: boolean;
  loading?: boolean;
}) {
  return (
    <button
      {...rest}
      className={buttonClass(variant, small)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
    >
      {loading && <span className="spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}

export function PageHead({
  title,
  sub,
  actions,
}: {
  title: string;
  sub?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <p className="sub">{sub}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export function Card({
  title,
  children,
  ...rest
}: { title?: string; children: ReactNode } & HTMLAttributes<HTMLElement>) {
  return (
    <section {...rest} className={`card${rest.className ? ` ${rest.className}` : ''}`}>
      {title && <h2>{title}</h2>}
      {children}
    </section>
  );
}

export function EmptyState({
  icon = 'receipt',
  title,
  children,
  action,
}: {
  icon?: string;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <Icon name={icon} size="lg" />
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="visually-hidden">Loading</span>
      {Array.from({ length: lines }, (_, i) => (
        <div
          key={i}
          className="skeleton"
          style={{ blockSize: 16, marginBlock: 10, inlineSize: `${90 - i * 12}%` }}
        />
      ))}
    </div>
  );
}

/** A figure card as designed: label with an icon chip, the value large, and one line of context. */
export function Stat({
  label,
  value,
  hint,
  icon = 'wallet',
  chip,
  tone,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: string;
  chip?: 'gold' | 'red' | 'blue';
  tone?: 'danger';
}) {
  return (
    <div className="card stat lift">
      <div className="top">
        <span className="label">{label}</span>
        <span className={`chip${chip ? ` ${chip}` : ''}`}>
          <Icon name={icon} />
        </span>
      </div>
      <div
        className="value money"
        style={tone === 'danger' ? { color: 'var(--danger-text)' } : undefined}
      >
        {value}
      </div>
      {hint && <span className="muted small">{hint}</span>}
    </div>
  );
}

/** An amount: tabular figures, minus sign and danger colour when negative. */
export function Money({ kobo, symbol }: { kobo: Kobo | null | undefined; symbol?: boolean }) {
  if (kobo === null || kobo === undefined || kobo === '') return <span className="muted">—</span>;
  const negative = BigInt(kobo) < 0n;
  return (
    <span className="money" style={negative ? { color: 'var(--danger-text)' } : undefined}>
      {formatNaira(kobo, { symbol })}
    </span>
  );
}
