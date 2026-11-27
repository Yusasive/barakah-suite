'use client';
import { ImportCsv } from '@/components/csv-import';
import { ExportCsv } from '@/components/list-export';
import {
  Alert,
  buttonClass,
  Card,
  EmptyState,
  Money,
  PageHead,
  Skeleton,
  StatusBadge,
} from '@barakah/ui';
import Link from 'next/link';
import { useState } from 'react';
import { showDate } from '@/lib/invoice-form';
import { Pager, SearchBox } from '@/components/list-kit';
import { useApi } from '@/lib/queries';
import { useDebounced } from '@/lib/use-debounced';
import { type JournalRow, sourceLabel } from '@/lib/journal-ui';
import { useSession } from '@/lib/session';

const PAGE = 20;
export default function JournalEntriesPage() {
  const { can } = useSession();
  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const [offset, setOffset] = useState(0);
  const q = useApi<{ entries: JournalRow[]; more: boolean }>(
    '/accounting/journal-entries',
    { search: term, limit: PAGE, offset },
    { enabled: can('accounting:journal:read') },
  );
  const docs = useApi<{
    journals: Array<{
      id: string;
      number: string;
      date: string;
      memo: string;
      state: string;
      by: string;
      reversal: boolean;
      total: string;
    }>;
  }>('/accounting/journals', { limit: 10 }, { enabled: can('accounting:journal:read') });
  if (!can('accounting:journal:read'))
    return <Alert tone="warning">You do not have permission to see journal entries.</Alert>;
  const rows = q.data?.entries ?? [];
  return (
    <>
      <PageHead
        title="Journal entries"
        sub="Every posting in your books. Invoices, receipts and payments post on their own; a manual journal is for an adjustment, and needs approval before it posts."
        actions={
          <div className="actions">
            <ExportCsv preset="journalEntries" query={{ search: term }} />
            <ImportCsv kind="journals" label="Import opening balances" />
            {can('accounting:journal:create') && (
              <Link className={buttonClass('primary')} href="/accounting/journals/new">
                New journal
              </Link>
            )}
          </div>
        }
      />
      {docs.data && docs.data.journals.length > 0 && (
        <Card title="Manual journals">
          <ul className="list" aria-label="Manual journals">
            {docs.data.journals.map((j) => (
              <li key={j.id}>
                <span>
                  <Link className="link" href={`/accounting/journals/${j.id}`}>
                    {j.number}
                  </Link>{' '}
                  {j.memo} <span className="muted small">· {j.by}</span>
                </span>
                <span>
                  <StatusBadge status={j.state} /> {j.reversal ? '' : <Money kobo={j.total} />}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="toolbar">
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setOffset(0);
          }}
          placeholder="Entry number or description"
        />
      </div>
      {q.isPending ? (
        <Skeleton lines={5} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : rows.length === 0 ? (
        <EmptyState title={term ? 'No entries match' : 'No entries yet'}>
          {term
            ? 'Try a different number or word.'
            : 'Entries appear here as you record sales and spending.'}
        </EmptyState>
      ) : (
        <>
          <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Journal entries">
            <table className="table">
              <caption className="visually-hidden">Journal entries</caption>
              <thead>
                <tr>
                  <th>No.</th>
                  <th>Date</th>
                  <th>From</th>
                  <th>Description</th>
                  <th className="num-col">Amount</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link className="link" href={`/accounting/journal-entries/${r.id}`}>
                        {r.number}
                      </Link>
                    </td>
                    <td>{showDate(r.date)}</td>
                    <td>
                      {sourceLabel(r.source)}
                      {r.reversal ? ' (reversal)' : ''}
                    </td>
                    <td>{r.memo ?? '—'}</td>
                    <td className="num-col">
                      <Money kobo={r.total} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager
            offset={offset}
            shown={rows.length}
            size={PAGE}
            more={q.data!.more}
            onChange={setOffset}
          />
        </>
      )}
    </>
  );
}
