'use client';
import {
  Alert,
  Button,
  buttonClass,
  EmptyState,
  Money,
  PageHead,
  SelectField,
  Skeleton,
  StatusBadge,
  TextField,
} from '@barakah/ui';
import Link from 'next/link';
import { useState } from 'react';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { InvoiceRow } from '@/lib/types';

const PAGE = 20;
const STATUSES = ['draft', 'submitted', 'partially_paid', 'paid', 'overdue', 'cancelled'];
const LABEL: Record<string, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  partially_paid: 'Partially paid',
  paid: 'Paid',
  overdue: 'Overdue',
  cancelled: 'Cancelled',
};

export default function InvoicesPage() {
  const { can } = useSession();
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [offset, setOffset] = useState(0);
  const q = useApi<{ invoices: InvoiceRow[] }>('/accounting/invoices', {
    status,
    from,
    to,
    limit: PAGE + 1,
    offset,
  });
  const rows = q.data?.invoices.slice(0, PAGE) ?? [];
  const more = (q.data?.invoices.length ?? 0) > PAGE;
  const filtered = Boolean(status || from || to);
  const reset = (fn: () => void) => () => {
    fn();
    setOffset(0);
  };

  return (
    <>
      <PageHead
        title="Sales invoices"
        sub="Invoices you have raised, and what is owed on each."
        actions={
          can('accounting:invoice:create') && (
            <Link className={buttonClass('primary')} href="/accounting/invoices/new">
              New invoice
            </Link>
          )
        }
      />
      <div className="toolbar">
        <SelectField
          label="Status"
          value={status}
          onChange={(e) => reset(() => setStatus(e.target.value))()}
        >
          <option value="">All</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {LABEL[s]}
            </option>
          ))}
        </SelectField>
        <TextField
          label="From"
          type="date"
          value={from}
          onChange={(e) => reset(() => setFrom(e.target.value))()}
        />
        <TextField
          label="To"
          type="date"
          value={to}
          onChange={(e) => reset(() => setTo(e.target.value))()}
        />
        {filtered && (
          <Button
            variant="ghost"
            onClick={reset(() => {
              setStatus('');
              setFrom('');
              setTo('');
            })}
          >
            Clear filters
          </Button>
        )}
      </div>
      {q.isPending ? (
        <Skeleton lines={5} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : rows.length === 0 ? (
        <EmptyState
          title={filtered ? 'No invoices match' : 'No invoices yet'}
          action={
            !filtered && can('accounting:invoice:create') ? (
              <Link className={buttonClass('primary')} href="/accounting/invoices/new">
                Create your first invoice
              </Link>
            ) : undefined
          }
        >
          {filtered
            ? 'Try different dates or another status.'
            : 'Create one to see it here with what is owed.'}
        </EmptyState>
      ) : (
        <>
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Sales invoices">
            <table className="table">
              <caption className="visually-hidden">Sales invoices</caption>
              <thead>
                <tr>
                  <th>Number</th>
                  <th>Customer</th>
                  <th>Issued</th>
                  <th>Due</th>
                  <th>Status</th>
                  <th className="num-col">Amount</th>
                  <th className="num-col">Owing</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <Link className="link" href={`/accounting/invoices/${i.id}`}>
                        {i.number ?? 'Draft'}
                      </Link>
                    </td>
                    <td>{i.contact.name}</td>
                    <td>{showDate(i.issueDate)}</td>
                    <td>{showDate(i.dueDate)}</td>
                    <td>
                      <StatusBadge status={i.status} />
                    </td>
                    <td className="num-col">
                      <Money kobo={i.total} />
                    </td>
                    <td className="num-col">
                      <Money kobo={i.outstanding} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div
            className="muted small"
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
          >
            <span>
              Showing {offset + 1} to {offset + rows.length}
            </span>
            <span>
              <Button
                small
                variant="ghost"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE))}
              >
                Previous
              </Button>{' '}
              <Button
                small
                variant="ghost"
                disabled={!more}
                onClick={() => setOffset(offset + PAGE)}
              >
                Next
              </Button>
            </span>
          </div>
        </>
      )}
    </>
  );
}
