'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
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
import { withFrom } from '@/components/back-link';
import { ContactLocations } from '@/components/contact-locations';
import { sourceHref } from '@/components/report-views';
import { ContactModal } from '@/components/contact-modal';
import { apiFile, saveFile } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Contact, Statement } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

const TONE: Record<string, 'info' | 'success' | 'warning' | 'neutral'> = {
  sales_invoice: 'info',
  receipt: 'success',
  credit_note: 'warning',
  quick_sale: 'neutral',
};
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
  const [editing, setEditing] = useState(false);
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
            {can('accounting:contact:edit') && (
              <Button variant="ghost" onClick={() => setEditing(true)}>
                Edit
              </Button>
            )}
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
      <ContactModal kind="customer" contact={k} open={editing} onClose={() => setEditing(false)} />
      {act.message && <Alert tone="danger">{act.message}</Alert>}
      <div className="cols-3-1">
        <div className="stats">
          <Stat
            label="Owes you"
            icon="hand-coins"
            chip={k.balance !== undefined && BigInt(k.balance) > 0n ? 'gold' : undefined}
            value={
              <span data-testid="balance">
                {k.balance !== undefined ? <Money kobo={k.balance} /> : '—'}
              </span>
            }
            hint="Open invoices, less payments and credit"
          />
          <Stat
            label="Payment terms"
            icon="calendar"
            chip="blue"
            value={`${k.paymentTermsDays} days`}
            hint="Used to work out due dates"
          />
        </div>
        <Card title="Contact">
          <ul className="contact-list">
            <li>
              <Icon name="users" size="sm" />
              <span>{k.phone ?? <span className="muted">No phone</span>}</span>
            </li>
            <li>
              <Icon name="inbox" size="sm" />
              <span>{k.email ?? <span className="muted">No e-mail</span>}</span>
            </li>
            <li>
              <Icon name="building" size="sm" />
              <span>{k.address ?? <span className="muted">No address</span>}</span>
            </li>
          </ul>
        </Card>
      </div>
      <ContactLocations contactId={k.id} name={k.name} />
      <h2 className="section-title">Statement</h2>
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
      {st.isPending ? (
        <Skeleton lines={4} />
      ) : st.isError ? (
        <Alert tone="danger">{st.error.message}</Alert>
      ) : st.data.rows.length === 0 ? (
        <EmptyState title="Nothing in this period">
          Invoices, payments and credit notes for this customer appear here.
        </EmptyState>
      ) : (
        <div
          className="table-wrap stack"
          tabIndex={0}
          role="region"
          aria-label="Customer statement"
        >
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
                  <td colSpan={5} className="muted">
                    Balance brought forward
                  </td>
                  <td className="num-col">
                    <Money kobo={st.data.openingBalance} />
                  </td>
                </tr>
              )}
              {st.data.rows.map((r) => (
                <tr key={`${r.entryNo}-${r.debit}-${r.credit}`}>
                  <td>{showDate(r.date)}</td>
                  <td>
                    <Badge tone={TONE[r.type] ?? 'neutral'}>
                      {TYPE[r.type] ?? r.type.replace(/_/g, ' ')}
                    </Badge>
                    {r.reversal ? <span className="muted small"> (reversed)</span> : ''}
                  </td>
                  <td>
                    {(() => {
                      const href = r.document ? sourceHref(r.type, r.sourceId) : null;
                      return href ? (
                        <Link
                          className="link"
                          href={withFrom(href, `/accounting/customers/${k.id}`, k.name)}
                        >
                          {r.document}
                        </Link>
                      ) : (
                        (r.document ?? '—')
                      );
                    })()}
                  </td>
                  <td className="num-col out">{r.debit !== '0' ? <Money kobo={r.debit} /> : ''}</td>
                  <td className="num-col in">
                    {r.credit !== '0' ? <Money kobo={r.credit} /> : ''}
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
  );
}
