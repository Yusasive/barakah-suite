'use client';
import { Badge } from '@barakah/ui';
import { showDate } from '@/lib/invoice-form';
import type { Plan } from '@/lib/talent-types';

/** Improvement and development plans, as the employee, their supervisor and HR read them. */
export function PlanList({ plans }: { plans: Plan[] }) {
  return (
    <ul className="plan-list">
      {plans.map((p) => (
        <li key={p.id}>
          <div className="plan-head">
            <strong>
              {p.kind === 'pip' ? 'Performance improvement plan' : 'Development plan'}
            </strong>
            <Badge
              tone={
                p.status === 'completed' ? 'success' : p.status === 'cancelled' ? 'neutral' : 'info'
              }
            >
              {p.status.replace('_', ' ')}
            </Badge>
            <span className="muted small">
              Due {showDate(p.deadline)}
              {p.nextReview ? ` · next review ${showDate(p.nextReview)}` : ''}
              {p.supervisorName ? ` · with ${p.supervisorName}` : ''}
            </span>
          </div>
          <dl className="kv compact">
            <dt>Gaps</dt>
            <dd>{p.gaps}</dd>
            <dt>Improvements needed</dt>
            <dd>{p.improvements}</dd>
            {p.training && (
              <>
                <dt>Training</dt>
                <dd>{p.training}</dd>
              </>
            )}
            <dt>Expected outcomes</dt>
            <dd>{p.outcomes}</dd>
            {p.progressNote && (
              <>
                <dt>Progress</dt>
                <dd>{p.progressNote}</dd>
              </>
            )}
          </dl>
        </li>
      ))}
    </ul>
  );
}
