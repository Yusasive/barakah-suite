'use client';
import {
  Alert,
  Button,
  EmptyState,
  Icon,
  Money,
  PageHead,
  Skeleton,
  Stat,
  TextField,
} from '@barakah/ui';
import Link from 'next/link';
import { use, useState } from 'react';
import { apiFile, saveFile } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { CashBook } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

export default function CashBookPage({ params }: { params: Promise<{ accountId: string }> }) {
  const { accountId } = use(params);
  const { can } = useSession();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const q = useApi<CashBook>(`/accounting/cash-and-bank/${accountId}/book`, { from, to });
  const act = useSubmit();
  if (!can('reports:report:read'))
    return <Alert tone="warning">You do not have permission to see reports. Ask the owner.</Alert>;
  const download = (format: 'xlsx' | 'pdf') =>
    void act.run(async () => {
      const f = await apiFile(`/accounting/cash-and-bank/${accountId}/book`, {
        query: { from, to, format },
      });
      saveFile(f.blob, f.fileName);
    });
  return (
    <>
      <PageHead
        title={q.data ? `${q.data.account.name}: book` : 'Cash book'}
        sub="Every movement with a running balance. It is the ledger, so it always agrees with it."
        actions={
          <Link className="btn btn-ghost" href="/accounting/banking">
            All accounts
          </Link>
        }
      />
      {act.message && <Alert tone="danger">{act.message}</Alert>}
      <div className="toolbar">
        <TextField
          label="From"
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <TextField label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        {can('reports:report:export') && (
          <>
            <div className="toolbar-end">
              <Button allowReadOnly variant="secondary" onClick={() => download('pdf')}>
                <Icon name="file-text" size="sm" /> Download PDF
              </Button>
              <Button allowReadOnly variant="secondary" onClick={() => download('xlsx')}>
                <Icon name="file-text" size="sm" /> Download Excel
              </Button>
            </div>
          </>
        )}
      </div>
      {q.isPending ? (
        <Skeleton lines={5} />
      ) : q.isError ? (
        <Alert tone="danger">
          {q.error.status === 404 ? 'That account was not found.' : q.error.message}
        </Alert>
      ) : (
        <>
          <div className="stats">
            <Stat
              label="Opening balance"
              icon="book-open-text"
              value={<Money kobo={q.data.openingBalance} />}
              hint={from ? `On ${showDate(from)}` : 'At the start'}
            />
            <Stat
              label="Received"
              icon="arrow-down-right"
              value={<Money kobo={q.data.totalReceived} />}
              hint="Money in"
            />
            <Stat
              label="Paid out"
              icon="arrow-up-right"
              chip="red"
              value={<Money kobo={q.data.totalPaid} />}
              hint="Money out"
            />
            <Stat
              label="Closing balance"
              icon="landmark"
              chip="gold"
              value={
                <span data-testid="closing">
                  <Money kobo={q.data.closingBalance} />
                </span>
              }
              hint={to ? `On ${showDate(to)}` : 'Now'}
            />
          </div>
          {q.data.rows.length === 0 ? (
            <EmptyState title="No movements">
              Nothing has gone in or out of this account in this period.
            </EmptyState>
          ) : (
            <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Cash book">
              <table className="table">
                <caption className="visually-hidden">Cash book</caption>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Details</th>
                    <th className="num-col">Received</th>
                    <th className="num-col">Paid out</th>
                    <th className="num-col">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.rows.map((r, i) => (
                    <tr key={`${r.entryNo}-${i}`}>
                      <td>{showDate(r.date)}</td>
                      <td>
                        {r.memo ?? r.type.replace(/_/g, ' ')}
                        {r.reversal ? ' (reversed)' : ''}
                      </td>
                      <td className="num-col in">
                        {r.received !== '0' ? <Money kobo={r.received} /> : ''}
                      </td>
                      <td className="num-col out">
                        {r.paid !== '0' ? <Money kobo={r.paid} /> : ''}
                      </td>
                      <td className="num-col bal">
                        <Money kobo={r.balance} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}
