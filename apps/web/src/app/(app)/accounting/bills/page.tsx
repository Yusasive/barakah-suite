'use client';
import { ImportCsv } from '@/components/csv-import';
import { ExportCsv } from '@/components/list-export';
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
import { Pager, PartyCell, SearchBox } from '@/components/list-kit';
import { useDebounced } from '@/lib/use-debounced';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { BillRow } from '@/lib/types';

const PAGE = 20;
const STATUSES = ['draft', 'open', 'partially_paid', 'paid', 'overdue', 'cancelled'];
const LABEL: Record<string, string> = {
  draft: 'Draft',
  open: 'Awaiting payment',
  partially_paid: 'Partially paid',
  paid: 'Paid',
  overdue: 'Overdue',
  cancelled: 'Cancelled',
};

export default function BillsPage() {
  const { can } = useSession();
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const [offset, setOffset] = useState(0);
  const q = useApi<{ bills: BillRow[] }>('/accounting/bills', {
    status,
    from,
    to,
    search: term,
    limit: PAGE + 1,
    offset,
  });
  const rows = q.data?.bills.slice(0, PAGE) ?? [];
  const more = (q.data?.bills.length ?? 0) > PAGE;
  const filtered = Boolean(term || status || from || to);
  const reset = (fn: () => void) => () => {
    fn();
    setOffset(0);
  };

  return (
    <>
      <PageHead
        title="Bills"
        sub="What suppliers have billed you, and what is still unpaid."
        actions={
          <div className="actions">
            <ExportCsv preset="bills" query={{ status, from, to, search: term }} />
            <ImportCsv kind="bills" />
            {can('accounting:bill:create') && (
              <Link className={buttonClass('primary')} href="/accounting/bills/new">
                Record a bill
              </Link>
            )}
          </div>
        }
      />
      <div className="toolbar">
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setOffset(0);
          }}
          placeholder="Number, supplier or their reference"
        />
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
            allowReadOnly
            variant="ghost"
            onClick={reset(() => {
              setSearch('');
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
          title={filtered ? 'No bills match' : 'No bills yet'}
          action={
            !filtered && can('accounting:bill:create') ? (
              <Link className={buttonClass('primary')} href="/accounting/bills/new">
                Record your first bill
              </Link>
            ) : undefined
          }
        >
          {filtered
            ? 'Try different words or dates, or another status.'
            : 'Record a supplier bill to see what you owe.'}
        </EmptyState>
      ) : (
        <>
          <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Bills">
            <table className="table">
              <caption className="visually-hidden">Bills</caption>
              <thead>
                <tr>
                  <th>Number</th>
                  <th>Supplier</th>
                  <th>Bill date</th>
                  <th>Due</th>
                  <th>Status</th>
                  <th className="num-col">Amount</th>
                  <th className="num-col">Unpaid</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <Link className="link" href={`/accounting/bills/${i.id}`}>
                        {i.number ?? 'Draft'}
                        {i.supplierRef ? ` · ${i.supplierRef}` : ''}
                      </Link>
                    </td>
                    <td>
                      <Link className="link" href={`/accounting/suppliers/${i.contact.id}`}>
                        <PartyCell name={i.contact.name} />
                      </Link>
                    </td>
                    <td>{showDate(i.billDate)}</td>
                    <td>{showDate(i.dueDate)}</td>
                    <td>
                      <StatusBadge
                        status={i.status === 'draft' && i.approval ? i.approval : i.status}
                      />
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
          <Pager offset={offset} shown={rows.length} size={PAGE} more={more} onChange={setOffset} />
        </>
      )}
    </>
  );
}
