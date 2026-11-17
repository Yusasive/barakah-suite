import { Icon } from '@barakah/ui';

const STEPS = ['Draft', 'Waiting for approval', 'Approved', 'Paid'];
type Copy = { title: string; text: string; icon: string; tone: string };
interface Kind {
  steps: string[];
  copy: Record<string, Copy>;
}

/** What each stage means for a document that is approved before it takes effect. */
const gated = (noun: string, done: string, draftText: string): Kind => ({
  steps: ['Draft', 'Waiting for approval', done],
  copy: {
    draft: { title: `This ${noun} is a draft`, text: draftText, icon: 'file-text', tone: 'info' },
    pending_approval: {
      title: 'Waiting for approval',
      text: 'Someone other than its author will approve it, reject it with a reason, or ask for corrections. You will be told which.',
      icon: 'hourglass',
      tone: 'warning',
    },
    under_review: {
      title: 'Being reviewed',
      text: 'An approver has started checking it. You will be told when they decide.',
      icon: 'hourglass',
      tone: 'warning',
    },
    changes_requested: {
      title: 'Changes were requested',
      text: `The reviewer asked for corrections. Open the approval request to read what to change, edit the ${noun}, then submit it again.`,
      icon: 'file-text',
      tone: 'warning',
    },
    rejected: {
      title: `This ${noun} was rejected`,
      text: 'It will not go through. Open the approval request to see why. You can reopen it to correct and resubmit it, or delete it.',
      icon: 'ban',
      tone: 'danger',
    },
    approved: {
      title: 'Approved',
      text: 'It has been approved and is waiting for the last step.',
      icon: 'circle-check',
      tone: 'success',
    },
  },
});
const KINDS: Record<string, Kind> = {
  invoice: gated(
    'invoice',
    'Issued to the customer',
    'Submit it for approval. It is issued to the customer as soon as it is approved, and until then nothing is posted.',
  ),
  bill: gated(
    'bill',
    'Posted',
    "Attach the supplier's invoice, then submit it for approval. It is posted to your books, and can be paid, once it is approved.",
  ),
  expense: gated(
    'expense',
    'Posted',
    'Attach the receipt, then submit it for approval. Someone else decides, and it is posted to the books once approved.',
  ),
};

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
export function ApprovalBanner({
  approval,
  kind = 'payment',
}: {
  approval: string | null;
  kind?: 'payment' | 'invoice' | 'bill' | 'expense';
}) {
  const state = approval ?? 'draft';
  const k = KINDS[kind];
  const table = k ? k.copy : COPY;
  const steps = k ? k.steps : STEPS;
  const copy = table[state] ?? table.draft!;
  const at =
    state === 'draft' || state === 'changes_requested'
      ? 0
      : state === 'pending_approval' || state === 'under_review'
        ? 1
        : -1;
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
          {steps.map((label, i) => (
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
