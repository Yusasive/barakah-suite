import { Icon } from '@barakah/ui';

const STEPS = ['Draft', 'Waiting for approval', 'Approved', 'Paid'];

const COPY: Record<string, { title: string; text: string; icon: string; tone: string }> = {
  draft: {
    title: 'This payment is a draft',
    text: 'Send it for approval first. Someone other than its author has to approve it before it can be paid.',
    icon: 'file-text',
    tone: 'info',
  },
  pending_approval: {
    title: 'Waiting for approval',
    text: 'Someone other than its author has to approve this before it can be paid. You will be told when they decide.',
    icon: 'hourglass',
    tone: 'warning',
  },
  rejected: {
    title: 'This payment was rejected',
    text: 'It cannot be paid. Open the approval request to see why, then raise a new payment if it is still needed.',
    icon: 'ban',
    tone: 'danger',
  },
};

/** Where a payment stands on its way to being paid: what is happening now, and what must happen next. */
export function ApprovalBanner({ approval }: { approval: string | null }) {
  const state = approval ?? 'draft';
  const copy = COPY[state] ?? COPY.draft!;
  const at = state === 'draft' ? 0 : state === 'pending_approval' ? 1 : -1;
  return (
    <section className={`flow-banner ${copy.tone}`} role="status" aria-label="Approval progress">
      <div className="flow-head">
        <span className="flow-icon" aria-hidden="true">
          <Icon name={copy.icon} />
        </span>
        <div>
          <p className="flow-title">{copy.title}</p>
          <p className="flow-text">{copy.text}</p>
        </div>
      </div>
      {at >= 0 && (
        <ol className="flow-steps" aria-label="Steps">
          {STEPS.map((label, i) => (
            <li key={label} className={i < at ? 'done' : i === at ? 'now' : undefined}>
              <span className="flow-dot" aria-hidden="true">
                {i < at ? <Icon name="check-check" size="sm" /> : i + 1}
              </span>
              {label}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
