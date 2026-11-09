'use client';
import {
  Alert,
  Button,
  buttonClass,
  Card,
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
import { use, useState } from 'react';
import { api } from '@/lib/api';
import { lagosToday, showDate } from '@/lib/invoice-form';
import { METHOD_LABEL } from '@/lib/methods';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Account, Requisition } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

export default function RequisitionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const q = useApi<Requisition>(`/accounting/requisitions/${id}`);
  const accounts = useApi<{ accounts: Account[] }>(
    '/accounting/accounts',
    { type: 'expense', active: 'true' },
    { enabled: can('accounting:account:read') && can('accounting:payment:create') },
  );
  const [accountId, setAccountId] = useState('');
  const [method, setMethod] = useState('bank_transfer');
  const [paidDate, setPaidDate] = useState(lagosToday());
  const s = useSubmit();
  if (q.isPending) return <Skeleton lines={5} />;
  if (q.isError)
    return (
      <Alert tone="danger">
        {q.error.status === 404 ? 'That requisition was not found.' : q.error.message}
      </Alert>
    );
  const r = q.data;
  const canPay = r.state === 'approved' && can('accounting:payment:create');
  return (
    <>
      <PageHead
        title={`${r.number}: ${r.title}`}
        sub={`Requested by ${r.requester.name}`}
        actions={
          <>
            <StatusBadge status={r.state} />
            <Link className={buttonClass('secondary')} href={`/approvals/${r.workflowId}`}>
              {r.state === 'draft' ? 'Send for approval' : 'Approval history'}
            </Link>
          </>
        }
      />
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <Card>
        <dl className="kv">
          <>
            <dt>Amount</dt>
            <dd>
              <Money kobo={r.amount} />
            </dd>
          </>
          {r.payee && (
            <>
              <dt>Pay to</dt>
              <dd>{r.payee.name}</dd>
            </>
          )}
          {r.neededBy && (
            <>
              <dt>Needed by</dt>
              <dd>{showDate(r.neededBy)}</dd>
            </>
          )}
          {r.paidAt && (
            <>
              <dt>Paid</dt>
              <dd>{showDate(r.paidAt)}</dd>
            </>
          )}
        </dl>
        {r.purpose && (
          <p className="muted" style={{ whiteSpace: 'pre-wrap' }}>
            {r.purpose}
          </p>
        )}
      </Card>
      {canPay && (
        <Card title="Pay this requisition">
          <p className="muted small">
            Choose which expense it is and how the money leaves. This records it in the books.
          </p>
          <div className="form-grid">
            <SelectField
              label="Expense account"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              required
            >
              <option value="">Choose…</option>
              {accounts.data?.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} {a.name}
                </option>
              ))}
            </SelectField>
            <SelectField label="Paid by" value={method} onChange={(e) => setMethod(e.target.value)}>
              {Object.entries(METHOD_LABEL).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </SelectField>
            <TextField
              label="Date paid"
              type="date"
              value={paidDate}
              onChange={(e) => setPaidDate(e.target.value)}
              required
            />
          </div>
          <Button
            loading={s.pending}
            disabled={!accountId}
            onClick={() =>
              void s.run(async () => {
                await api(`/accounting/requisitions/${r.id}/pay`, {
                  method: 'POST',
                  body: { accountId, method, paidDate },
                });
                await qc.invalidateQueries();
                toast('Requisition paid');
              })
            }
          >
            Pay {r.number}
          </Button>
        </Card>
      )}
    </>
  );
}
