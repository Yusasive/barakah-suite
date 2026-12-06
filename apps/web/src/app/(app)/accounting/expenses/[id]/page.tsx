'use client';
import { methodName } from '@/components/payment-method-select';
import {
  Alert,
  Button,
  buttonClass,
  Card,
  Modal,
  Money,
  PageHead,
  SelectField,
  Skeleton,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useState } from 'react';
import { ApprovalBanner } from '@/components/approval-banner';
import { ApprovalTrail } from '@/components/approval-trail';
import { Attachments } from '@/components/attachments';
import { BankSelect } from '@/components/bank-select';
import { DeleteDraft } from '@/components/confirm';
import { api } from '@/lib/api';
import { lagosToday, showDate } from '@/lib/invoice-form';
import { METHOD_LABEL } from '@/lib/methods';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Expense } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

export default function ExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const { can, state } = useSession();
  const q = useApi<Expense>(`/accounting/expenses/${id}`);
  const act = useSubmit();
  const [paying, setPaying] = useState(false);
  const [method, setMethod] = useState('bank_transfer');
  const [bankId, setBankId] = useState('');
  const [paidDate, setPaidDate] = useState(lagosToday());
  if (q.isPending) return <Skeleton lines={5} />;
  if (q.isError)
    return (
      <Alert tone="danger">
        {q.error.status === 404 ? 'That expense was not found.' : q.error.message}
      </Alert>
    );
  const e = q.data;
  const mine = state.status === 'ready' && state.me.id === e.claimant.id;
  const withAuthor = ['draft', 'changes_requested'].includes(e.state);
  const posted = e.state === 'posted';
  const run = (label: string, fn: () => Promise<void>) =>
    void act.run(async () => {
      await fn();
      await qc.invalidateQueries();
      toast(label);
    });

  return (
    <>
      <PageHead
        title={e.number ? `Expense ${e.number}` : 'Expense'}
        sub={`${e.claimant.name} · ${e.category.name}`}
        actions={
          <>
            <StatusBadge status={e.state} />
            {mine && withAuthor && (
              <>
                <Link
                  className={buttonClass('secondary')}
                  href={`/accounting/expenses/${e.id}/edit`}
                >
                  Edit
                </Link>
                <Button
                  loading={act.pending}
                  onClick={() =>
                    run(
                      'Submitted for approval',
                      async () =>
                        void (await api(`/workflow/instances/${e.workflowId}/submit`, {
                          method: 'POST',
                          body: {},
                        })),
                    )
                  }
                >
                  Submit for approval
                </Button>
              </>
            )}
            {!withAuthor && !posted && (
              <Link className={buttonClass('secondary')} href={`/approvals/${e.workflowId}`}>
                Open approval request
              </Link>
            )}
            {e.awaitingReimbursement && can('accounting:payment:create') && (
              <Button onClick={() => setPaying(true)}>Reimburse</Button>
            )}
          </>
        }
      />
      {act.message && <Alert tone="danger">{act.message}</Alert>}
      {!posted && <ApprovalBanner kind="expense" approval={e.state} />}
      {e.awaitingReimbursement && (
        <Alert tone="info">
          Approved and recorded in the books. {e.claimant.name} paid this themselves, so the
          business now owes them this amount. Use Reimburse when you pay them back.
        </Alert>
      )}
      <Modal open={paying} onClose={() => setPaying(false)} title="Pay this back" wide>
        <div className="form-grid">
          <SelectField label="How" value={method} onChange={(x) => setMethod(x.target.value)}>
            {Object.entries(METHOD_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </SelectField>
          <BankSelect
            label="Paid from"
            method={method}
            value={bankId}
            onChange={setBankId}
            onMethod={setMethod}
          />
          <TextField
            label="Date paid"
            type="date"
            value={paidDate}
            max={lagosToday()}
            onChange={(x) => setPaidDate(x.target.value)}
            required
          />
        </div>
        <div className="modal-actions">
          <Button allowReadOnly variant="ghost" onClick={() => setPaying(false)}>
            Not now
          </Button>
          <Button
            loading={act.pending}
            onClick={() =>
              run('Reimbursed', async () => {
                await api(`/accounting/expenses/${e.id}/reimburse`, {
                  method: 'POST',
                  body: {
                    method,
                    paidDate,
                    ...(bankId && method !== 'cash' ? { bankAccountId: bankId } : {}),
                  },
                });
                setPaying(false);
              })
            }
          >
            Pay back
          </Button>
        </div>
      </Modal>
      <div className="cols-3-1">
        <Card>
          <dl className="kv">
            <>
              <dt>Amount</dt>
              <dd>
                <Money kobo={e.amount} />
              </dd>
            </>
            <>
              <dt>Date</dt>
              <dd>{showDate(e.date)}</dd>
            </>
            <>
              <dt>What it was for</dt>
              <dd>{e.description}</dd>
            </>
            {e.merchant && (
              <>
                <dt>Paid to</dt>
                <dd>{e.merchant}</dd>
              </>
            )}
            <>
              <dt>Paid by</dt>
              <dd>
                {e.paidBy === 'employee' ? `${e.claimant.name}, to be reimbursed` : 'The business'},{' '}
                {methodName(e)}
              </dd>
            </>
          </dl>
          <Attachments
            type="expense"
            id={e.id}
            title="Receipt and documents"
            canAdd={mine && withAuthor}
          />
          <ApprovalTrail workflowId={e.workflowId} />
        </Card>
        <div>
          {mine && e.state === 'draft' && (
            <DeleteDraft
              noun="expense"
              onDelete={async () => {
                await api(`/accounting/expenses/${e.id}`, { method: 'DELETE' });
                await qc.invalidateQueries();
                toast('Draft deleted');
                router.push('/accounting/expenses');
              }}
            />
          )}
        </div>
      </div>
    </>
  );
}
