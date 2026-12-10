'use client';
import { Badge, type Tone } from './basics';
import { type UiText, useUiText } from './ui-text';

const TONE: Record<keyof UiText['status'], Tone> = {
  draft: 'neutral',
  submitted: 'info',
  open: 'info',
  partially_paid: 'warning',
  paid: 'success',
  overdue: 'danger',
  cancelled: 'neutral',
  issued: 'info',
  posted: 'success',
  pending_approval: 'warning',
  approved: 'success',
  rejected: 'danger',
  under_review: 'info',
  changes_requested: 'warning',
  trialing: 'info',
  active: 'success',
  past_due: 'warning',
  expired: 'danger',
  packed: 'warning',
  dispatched: 'info',
  partially_delivered: 'warning',
  delivered: 'success',
};

export function StatusBadge({ status }: { status: string }) {
  const text = useUiText().status;
  const known = status in TONE ? (status as keyof typeof TONE) : null;
  return (
    <Badge tone={known ? TONE[known] : 'neutral'}>
      {known ? text[known] : status.replace(/_/g, ' ')}
    </Badge>
  );
}
