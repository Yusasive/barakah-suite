'use client';
import { Button, Icon, SelectField, TextField } from '@barakah/ui';
import { useEffect, useState } from 'react';
import { act, get } from '@/lib/api';
import type { CompanyDetail } from '@/lib/company-detail';
import { ActionForm } from './action-form';
import { RenewalReminderForm } from './renewal-reminder';

type Key =
  | 'suspend'
  | 'reinstate'
  | 'close'
  | 'trial'
  | 'free'
  | 'plan'
  | 'cancel'
  | 'reactivate'
  | 'bank'
  | 'remind';

const can = (d: CompanyDetail, p: string) => d.permissions.includes(p);

export function ActionBar({ detail: d, reload }: { detail: CompanyDetail; reload: () => void }) {
  const [open, setOpen] = useState<Key | null>(null);
  const c = d.company;
  const base = `/admin/companies/${c.id}`;
  const close = () => setOpen(null);
  const closed = c.status === 'closed';
  const sub = d.subscription;

  const buttons: Array<{ key: Key; label: string; icon: string; show: boolean; danger?: boolean }> =
    [
      {
        key: 'remind',
        label: 'Send renewal reminder',
        icon: 'bell',
        show:
          can(d, 'bulk:email') &&
          c.status === 'active' &&
          ['trialing', 'active', 'past_due', 'expired'].includes(c.lifecycle),
      },
      {
        key: 'suspend',
        label: 'Suspend',
        icon: 'lock',
        show: can(d, 'companies:status') && c.status === 'active',
        danger: true,
      },
      {
        key: 'reinstate',
        label: 'Reinstate',
        icon: 'lock-open',
        show: can(d, 'companies:status') && c.status === 'suspended',
      },
      {
        key: 'close',
        label: 'Close for good',
        icon: 'x',
        show: can(d, 'companies:close') && !closed,
        danger: true,
      },
      {
        key: 'trial',
        label: 'Extend trial',
        icon: 'clock',
        show:
          can(d, 'subscriptions:manage') &&
          !closed &&
          c.lifecycle !== 'active' &&
          c.lifecycle !== 'past_due',
      },
      {
        key: 'free',
        label: 'Give free time',
        icon: 'flag',
        show: can(d, 'subscriptions:manage') && !closed,
      },
      {
        key: 'bank',
        label: 'Record bank transfer',
        icon: 'landmark',
        show: can(d, 'subscriptions:manage') && !closed,
      },
      {
        key: 'plan',
        label: 'Change plan',
        icon: 'refresh-cw',
        show: can(d, 'subscriptions:manage') && !closed,
      },
      {
        key: 'cancel',
        label: 'Cancel subscription',
        icon: 'x',
        show:
          can(d, 'subscriptions:manage') &&
          !closed &&
          !!sub &&
          c.lifecycle !== 'cancelled' &&
          !sub.cancelAtPeriodEnd,
        danger: true,
      },
      {
        key: 'reactivate',
        label: 'Undo cancellation',
        icon: 'check',
        show:
          can(d, 'subscriptions:manage') &&
          !closed &&
          !!sub &&
          (c.lifecycle === 'cancelled' || sub.cancelAtPeriodEnd),
      },
    ];
  const shown = buttons.filter((b) => b.show);
  if (shown.length === 0) return null;

  return (
    <>
      <div className="toolbar" role="group" aria-label="Actions for this business">
        {shown.map((b) => (
          <Button
            key={b.key}
            type="button"
            small
            variant={b.danger ? 'secondary' : 'secondary'}
            onClick={() => setOpen(b.key)}
          >
            <Icon name={b.icon} size="sm" /> {b.label}
          </Button>
        ))}
      </div>

      {open === 'remind' && (
        <RenewalReminderForm
          ids={[c.id]}
          title={`Remind ${c.name} to renew`}
          onClose={close}
          onDone={reload}
        />
      )}
      {open === 'suspend' && (
        <ActionForm
          title={`Suspend ${c.name}`}
          sub="Nobody in this business will be able to use the app until it is reinstated."
          consequence="The owner is told by e-mail. People who belong to other businesses are not affected."
          submit="Suspend"
          danger
          done="Business suspended"
          onClose={close}
          onDone={reload}
          run={(reason) => act('POST', `${base}/status`, { to: 'suspended', reason })}
        />
      )}
      {open === 'reinstate' && (
        <ActionForm
          title={`Reinstate ${c.name}`}
          consequence="Everyone can sign in again, and the owner is told by e-mail."
          submit="Reinstate"
          done="Business reinstated"
          onClose={close}
          onDone={reload}
          run={(reason) => act('POST', `${base}/status`, { to: 'active', reason })}
        />
      )}
      {open === 'close' && (
        <ActionForm
          title={`Ask to close ${c.name}`}
          sub="Closing is permanent. A second super admin must approve it first."
          consequence="Nothing changes until it is approved. If you are the only super admin it happens at once."
          submit="Ask to close"
          danger
          done="Request sent for approval"
          onClose={close}
          onDone={reload}
          run={(reason) => act('POST', `${base}/close-request`, { reason })}
        />
      )}
      {open === 'trial' && <TrialForm base={base} name={c.name} onClose={close} onDone={reload} />}
      {open === 'free' && <FreeForm base={base} name={c.name} onClose={close} onDone={reload} />}
      {open === 'plan' && (
        <PlanForm base={base} current={sub?.planKey} onClose={close} onDone={reload} />
      )}
      {open === 'bank' && (
        <BankForm base={base} current={sub?.planKey} onClose={close} onDone={reload} />
      )}
      {open === 'cancel' && (
        <CancelForm
          base={base}
          paid={!!sub?.periodEnd && c.lifecycle !== 'trialing'}
          onClose={close}
          onDone={reload}
        />
      )}
      {open === 'reactivate' && (
        <ActionForm
          title="Undo the cancellation"
          sub="Works while there is paid time left."
          submit="Undo cancellation"
          done="Cancellation undone"
          onClose={close}
          onDone={reload}
          run={(reason) => act('POST', `${base}/subscription/reactivate`, { reason })}
        />
      )}
    </>
  );
}

interface FormProps {
  base: string;
  onClose: () => void;
  onDone: () => void;
}

function TrialForm({ base, name, onClose, onDone }: FormProps & { name: string }) {
  const [days, setDays] = useState('7');
  return (
    <ActionForm
      title={`Extend the trial for ${name}`}
      sub="Days are added to the end of the trial. A trial that has already ended starts again from today."
      consequence="The owner is told by e-mail."
      submit="Extend trial"
      done="Trial extended"
      onClose={onClose}
      onDone={onDone}
      run={(reason) =>
        act('POST', `${base}/subscription/extend-trial`, { days: Number(days), reason })
      }
    >
      <TextField
        label="Days to add"
        type="number"
        min={1}
        max={365}
        value={days}
        onChange={(e) => setDays(e.target.value)}
      />
    </ActionForm>
  );
}

function FreeForm({ base, name, onClose, onDone }: FormProps & { name: string }) {
  const [days, setDays] = useState('30');
  return (
    <ActionForm
      title={`Give ${name} free time`}
      sub="Adds days to what they have paid for. No invoice is raised and nothing is charged."
      consequence="The owner is told by e-mail."
      submit="Give free time"
      done="Free time added"
      onClose={onClose}
      onDone={onDone}
      run={(reason) =>
        act('POST', `${base}/subscription/grant-free-period`, { days: Number(days), reason })
      }
    >
      <TextField
        label="Days to give"
        type="number"
        min={1}
        max={365}
        value={days}
        onChange={(e) => setDays(e.target.value)}
      />
    </ActionForm>
  );
}

function usePlans() {
  const [plans, setPlans] = useState<Array<{ key: string; name: string }>>([]);
  useEffect(() => {
    get<{ plans: Array<{ key: string; name: string }> }>('/admin/companies/facets')
      .then((f) => setPlans(f.plans))
      .catch(() => setPlans([]));
  }, []);
  return plans;
}

function PlanForm({ base, current, onClose, onDone }: FormProps & { current?: string }) {
  const plans = usePlans();
  const [planKey, setPlanKey] = useState(current ?? '');
  const [when, setWhen] = useState('now');
  return (
    <ActionForm
      title="Change plan"
      sub="A plan with fewer seats than the business has people is refused."
      consequence="The owner is told by e-mail."
      submit="Change plan"
      done="Plan changed"
      onClose={onClose}
      onDone={onDone}
      run={(reason) => act('POST', `${base}/subscription/change-plan`, { planKey, when, reason })}
    >
      <SelectField label="New plan" value={planKey} onChange={(e) => setPlanKey(e.target.value)}>
        {plans.map((p) => (
          <option key={p.key} value={p.key}>
            {p.name}
          </option>
        ))}
      </SelectField>
      <SelectField label="When" value={when} onChange={(e) => setWhen(e.target.value)}>
        <option value="now">Now</option>
        <option value="renewal">At the next renewal</option>
      </SelectField>
    </ActionForm>
  );
}

function BankForm({ base, current, onClose, onDone }: FormProps & { current?: string }) {
  const plans = usePlans();
  const [planKey, setPlanKey] = useState(current ?? '');
  const [period, setPeriod] = useState('monthly');
  const [bankReference, setRef] = useState('');
  const [amount, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState('');
  return (
    <ActionForm
      title="Record a bank transfer"
      sub="Creates a paid invoice and a payment, and starts or extends their paid period, the same as an online payment."
      consequence="The owner gets a receipt by e-mail. The same bank reference cannot be recorded twice."
      reasonLabel="Note"
      reasonHint="Where the money came from, or who confirmed it."
      submit="Record payment"
      done="Payment recorded"
      onClose={onClose}
      onDone={onDone}
      run={(note) =>
        act('POST', `${base}/subscription/offline-payment`, {
          planKey,
          period,
          bankReference,
          note,
          ...(amount.trim() ? { amountKobo: String(Math.round(Number(amount) * 100)) } : {}),
          ...(paidOn ? { paidOn } : {}),
        })
      }
    >
      <SelectField
        label="Plan paid for"
        value={planKey}
        onChange={(e) => setPlanKey(e.target.value)}
      >
        {plans.map((p) => (
          <option key={p.key} value={p.key}>
            {p.name}
          </option>
        ))}
      </SelectField>
      <SelectField label="Period" value={period} onChange={(e) => setPeriod(e.target.value)}>
        <option value="monthly">Monthly</option>
        <option value="yearly">Yearly</option>
      </SelectField>
      <TextField
        label="Bank reference"
        value={bankReference}
        maxLength={64}
        onChange={(e) => setRef(e.target.value)}
      />
      <TextField
        label="Amount in naira (optional)"
        hint="Leave empty to charge the plan's list price."
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
      />
      <TextField
        label="Paid on (optional)"
        type="date"
        value={paidOn}
        max={new Date().toISOString().slice(0, 10)}
        onChange={(e) => setPaidOn(e.target.value)}
      />
    </ActionForm>
  );
}

function CancelForm({ base, paid, onClose, onDone }: FormProps & { paid: boolean }) {
  const [when, setWhen] = useState(paid ? 'period_end' : 'now');
  return (
    <ActionForm
      title="Cancel the subscription"
      sub={
        paid
          ? 'They keep what they paid for until the period ends, unless you cancel at once.'
          : 'There is nothing paid for, so this ends it now.'
      }
      consequence="The owner is told by e-mail."
      submit="Cancel subscription"
      danger
      done="Subscription cancelled"
      onClose={onClose}
      onDone={onDone}
      run={(reason) => act('POST', `${base}/subscription/cancel`, { when, reason })}
    >
      {paid && (
        <SelectField label="When" value={when} onChange={(e) => setWhen(e.target.value)}>
          <option value="period_end">At the end of the paid period</option>
          <option value="now">At once</option>
        </SelectField>
      )}
    </ActionForm>
  );
}
