import { Alert, formatNaira, Money, StatusBadge } from '@barakah/ui';
import type { Metadata } from 'next';
import { API_URL } from '@/lib/api';
import { bpToPercent, showDate } from '@/lib/invoice-form';

export const metadata: Metadata = { title: 'Invoice', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

interface PublicInvoice {
  company: { name: string; address: string | null; phone: string | null; email: string | null };
  number: string;
  status: string;
  billTo: string;
  issueDate: string;
  dueDate: string;
  lines: Array<{
    lineNo: number;
    description: string;
    quantityMilli: string;
    unitPrice: string;
    discountBp: number;
    taxRateBp: number;
    net: string;
  }>;
  totals: { gross: string; discount: string; vat: string; total: string };
  paid: string;
  balanceDue: string;
  notes: string | null;
  payment: string[];
}

const qty = (milli: string) => {
  const v = BigInt(milli);
  const f = (v % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return `${v / 1000n}${f ? `.${f}` : ''}`;
};

/** What a customer sees from the link in their e-mail. No account, no menu, nothing but the invoice. */
export default async function PublicInvoicePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  let inv: PublicInvoice | null = null;
  try {
    const res = await fetch(`${API_URL}/public/invoices/${encodeURIComponent(token)}`, {
      cache: 'no-store',
    });
    if (res.ok) inv = (await res.json()) as PublicInvoice;
  } catch {
    /* the API is unreachable: same page as an invalid link, with a gentler line below */
  }
  if (!inv)
    return (
      <main id="main" className="main" style={{ maxInlineSize: 640, marginInline: 'auto' }}>
        <h1>This link is not valid</h1>
        <Alert tone="warning">
          The link may have expired or been withdrawn. Ask the business that sent it for a new one.
        </Alert>
      </main>
    );
  const pdf = `${API_URL}/public/invoices/${encodeURIComponent(token)}/pdf`;

  return (
    <main id="main" className="main" style={{ maxInlineSize: 880, marginInline: 'auto' }}>
      <div className="page-head">
        <div>
          <p className="muted small">{inv.company.name}</p>
          <h1>Invoice {inv.number}</h1>
          <p className="sub">For {inv.billTo}</p>
        </div>
        <div className="actions">
          <StatusBadge status={inv.status} />
          <a className="btn btn-primary" href={pdf} target="_blank" rel="noopener noreferrer">
            Download PDF
          </a>
        </div>
      </div>
      <section className="card">
        <dl className="kv">
          <>
            <dt>Invoice date</dt>
            <dd>{showDate(inv.issueDate)}</dd>
          </>
          <>
            <dt>Due date</dt>
            <dd>{showDate(inv.dueDate)}</dd>
          </>
          <>
            <dt>Amount due</dt>
            <dd>
              <strong data-testid="public-balance">
                <Money kobo={inv.balanceDue} />
              </strong>
            </dd>
          </>
        </dl>
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Invoice items">
          <table className="table">
            <caption className="visually-hidden">Invoice items</caption>
            <thead>
              <tr>
                <th>Description</th>
                <th className="num-col">Qty</th>
                <th className="num-col">Price</th>
                <th className="num-col">VAT</th>
                <th className="num-col">Amount</th>
              </tr>
            </thead>
            <tbody>
              {inv.lines.map((l) => (
                <tr key={l.lineNo}>
                  <td>{l.description}</td>
                  <td className="num-col">{qty(l.quantityMilli)}</td>
                  <td className="num-col">
                    <Money kobo={l.unitPrice} />
                  </td>
                  <td className="num-col">{bpToPercent(l.taxRateBp)}%</td>
                  <td className="num-col">
                    <Money kobo={l.net} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="totals">
          <dl>
            <div>
              <dt>Subtotal</dt>
              <dd className="money">{formatNaira(inv.totals.gross)}</dd>
            </div>
            {inv.totals.discount !== '0' && (
              <div>
                <dt>Discount</dt>
                <dd className="money">-{formatNaira(inv.totals.discount)}</dd>
              </div>
            )}
            <div>
              <dt>VAT</dt>
              <dd className="money">{formatNaira(inv.totals.vat)}</dd>
            </div>
            <div className="grand">
              <dt>Total</dt>
              <dd className="money">{formatNaira(inv.totals.total)}</dd>
            </div>
            {inv.paid !== '0' && (
              <div>
                <dt>Paid</dt>
                <dd className="money">{formatNaira(inv.paid)}</dd>
              </div>
            )}
          </dl>
        </div>
      </section>
      {inv.payment.length > 0 && inv.balanceDue !== '0' && (
        <section className="card">
          <h2>How to pay</h2>
          {inv.payment.map((l) => (
            <p key={l} style={{ margin: 0 }}>
              {l}
            </p>
          ))}
          <p className="muted small">Please quote {inv.number} as the payment reference.</p>
        </section>
      )}
      {inv.notes && (
        <section className="card">
          <h2>Notes</h2>
          <p style={{ whiteSpace: 'pre-wrap' }}>{inv.notes}</p>
        </section>
      )}
      <p className="muted small">
        {[inv.company.address, inv.company.phone, inv.company.email].filter(Boolean).join(' · ')}
      </p>
    </main>
  );
}
