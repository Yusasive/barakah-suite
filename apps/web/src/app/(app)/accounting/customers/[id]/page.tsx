'use client';
import { Alert, Button, Card, EmptyState, Money, PageHead, Skeleton, TextField } from '@barakah/ui';
import Link from 'next/link';
import { use, useState } from 'react';
import { apiFile, saveFile } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Contact, Statement } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

const TYPE: Record<string, string> = {
  sales_invoice: 'Invoice',
  receipt: 'Payment',
  credit_note: 'Credit note',
  quick_sale: 'Quick sale',
};

export default function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useSession();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const c = useApi<Contact>(`/accounting/contacts/${id}`);
  const st = useApi<Statement>(`/accounting/contacts/${id}/statement`, { from, to });
  const act = useSubmit();
  if (c.isPending) return <Skeleton lines={5} />;
  if (c.isError)
    return (
      <Alert tone="danger">
        {c.error.status === 404 ? 'That customer was not found.' : c.error.message}
      </Alert>
    );
  const k = c.data;
  const download = (format: 'xlsx' | 'pdf') =>
    void act.run(async () => {
      const f = await apiFile(`/accounting/contacts/${id}/statement`, {
        query: { from, to, format },
      });
      saveFile(f.blob, f.fileName);
    });
  return (
    <>
      <PageHead
        title={k.name}
        sub={[k.phone, k.email].filter(Boolean).join(' · ') || 'Customer'}
        actions={
          <>
            {can('accounting:invoice:create') && (
              <Link className="btn btn-primary" href={`/accounting/invoices/new?contactId=${k.id}`}>
                New invoice
              </Link>
            )}
            {can('accounting:payment:create') && (
              <Link
                className="btn btn-secondary"
                href={`/accounting/receipts/new?contactId=${k.id}`}
              >
                Record payment
              </Link>
            )}
          </>
        }
      />
      {act.message && <Alert tone="danger">{act.message}</Alert>}
      <Card>
        <dl className="kv">
          <>
            <dt>Owes you</dt>
            <dd data-testid="balance">
              {k.balance !== undefined ? <Money kobo={k.balance} /> : '—'}
            </dd>
          </>
          <>
            <dt>Payment terms</dt>
            <dd>{k.paymentTermsDays} days</dd>
          </>
          {k.address && (
            <>
              <dt>Address</dt>
              <dd>{k.address}</dd>
            </>
          )}
        </dl>
      </Card>
      <h2>Statement</h2>
      <div className="toolbar">
        <TextField
          label="From"
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <TextField label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        {can('accounting:contact:export') && (
          <>
            <Button variant="secondary" onClick={() => download('pdf')}>
              Download PDF
            </Button>
            <Button variant="secondary" onClick={() => download('xlsx')}>
              Download Excel
            </Button>
          </>
        )}
      </div>
      {st.isPending ? (
        <Skeleton lines={4} />
      ) : st.isError ? (
        <Alert tone="danger">{st.error.message}</Alert>
      ) : st.data.rows.length === 0 ? (
        <EmptyState title="Nothing in this period">
          Invoices, payments and credit notes for this customer appear here.
        </EmptyState>
      ) : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Customer statement">
          <table className="table">
            <caption className="visually-hidden">Customer statement</caption>
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th>Document</th>
                <th className="num-col">Charged</th>
                <th className="num-col">Paid or credited</th>
                <th className="num-col">Balance</th>
              </tr>
            </thead>
            <tbody>
              {from && (
                <tr>
                  <td colSpan={5}>Balance brought forward</td>
                  <td className="num-col">
                    <Money kobo={st.data.openingBalance} />
                  </td>
                </tr>
              )}
              {st.data.rows.map((r) => (
                <tr key={`${r.entryNo}-${r.debit}-${r.credit}`}>
                  <td>{showDate(r.date)}</td>
                  <td>
                    {TYPE[r.type] ?? r.type.replace(/_/g, ' ')}
                    {r.reversal ? ' (reversed)' : ''}
                  </td>
                  <td>{r.document ?? '—'}</td>
                  <td className="num-col">{r.debit !== '0' ? <Money kobo={r.debit} /> : ''}</td>
                  <td className="num-col">{r.credit !== '0' ? <Money kobo={r.credit} /> : ''}</td>
                  <td className="num-col">
                    <Money kobo={r.balance} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
