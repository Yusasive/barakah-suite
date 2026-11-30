import { Alert, formatNaira, Money, StatusBadge } from '@barakah/ui';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PayOnline } from '@/components/pay-online';
import { API_URL } from '@/lib/api';
import { bpToPercent, showDate } from '@/lib/invoice-form';

export const metadata: Metadata = { title: 'Invoice', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

interface PublicInvoice {
  payOnline: boolean;
  company: {
    name: string;
    address: string | null;
    phone: string | null;
    email: string | null;
    hasLogo: boolean;
  };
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
  terms?: string | null;
  salesPerson?: string | null;
  location?: string | null;
  showSignatures?: boolean;
  branding?: boolean;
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
  let logo: string | null = null;
  try {
    const res = await fetch(`${API_URL}/public/invoices/${encodeURIComponent(token)}`, {
      cache: 'no-store',
    });
    if (res.ok) inv = (await res.json()) as PublicInvoice;
    // the logo is small, so it travels inside the page (the page's image policy allows inline images, not the API's address)
    if (inv?.company.hasLogo) {
      const l = await fetch(`${API_URL}/public/invoices/${encodeURIComponent(token)}/logo`, {
        cache: 'no-store',
      });
      const type = l.headers.get('content-type') ?? '';
      if (l.ok && /^image\/(png|jpeg)$/.test(type))
        logo = `data:${type};base64,${Buffer.from(await l.arrayBuffer()).toString('base64')}`;
    }
  } catch {
    /* the API is unreachable: same page as an invalid link, with a gentler line below */
  }
  if (!inv)
    return (
      <main id="main" className="main public-invoice">
        <h1>This link is not valid</h1>
        <Alert tone="warning">
          The link may have expired or been withdrawn. Ask the business that sent it for a new one.
        </Alert>
      </main>
    );
  const pdf = `${API_URL}/public/invoices/${encodeURIComponent(token)}/pdf`;

  const settled = inv.balanceDue === '0';
  const late = !settled && inv.dueDate < new Date().toISOString().slice(0, 10);

  return (
    <main id="main" className="main public-invoice">
      <header className="public-brand">
        {logo ? (
          <img className="public-logo" src={logo} alt="" />
        ) : (
          <span className="party-badge" aria-hidden="true">
            {(inv.company.name.trim()[0] ?? '?').toUpperCase()}
          </span>
        )}
        <strong>{inv.company.name}</strong>
      </header>

      <section className={`public-hero${settled ? ' paid' : late ? ' late' : ''}`}>
        <div>
          <h1>Invoice {inv.number}</h1>
          <p className="sub">For {inv.billTo}</p>
          <div className="public-status">
            <StatusBadge status={inv.status} />
            <span className="small">
              {settled
                ? 'Nothing more to pay. Thank you.'
                : late
                  ? `Was due on ${showDate(inv.dueDate)}`
                  : `Due on ${showDate(inv.dueDate)}`}
            </span>
          </div>
        </div>
        <div className="public-due">
          <span className="small">{settled ? 'Amount due' : 'Amount to pay'}</span>
          <strong data-testid="public-balance">
            <Money kobo={inv.balanceDue} />
          </strong>
          <a className="btn btn-primary" href={pdf} target="_blank" rel="noopener noreferrer">
            Download PDF
          </a>
        </div>
      </section>

      <Suspense>
        <PayOnline token={token} balance={inv.balanceDue} canPay={inv.payOnline} />
      </Suspense>

      <section className="card">
        <div className="public-dates">
          <div>
            <span className="muted small">Billed to</span>
            <strong>{inv.billTo}</strong>
          </div>
          <div>
            <span className="muted small">Invoice date</span>
            <strong>{showDate(inv.issueDate)}</strong>
          </div>
          <div>
            <span className="muted small">Due date</span>
            <strong>{showDate(inv.dueDate)}</strong>
          </div>
        </div>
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
        <div className="totals public-totals">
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
      {inv.payment.length > 0 && !settled && (
        <section className="card public-pay">
          <h2>How to pay</h2>
          <div className="public-pay-lines">
            {inv.payment.map((l) => (
              <p key={l}>{l}</p>
            ))}
          </div>
          <p className="muted small">Please quote {inv.number} as the payment reference.</p>
        </section>
      )}
      {inv.notes && (
        <section className="card">
          <h2>Notes</h2>
          <p style={{ whiteSpace: 'pre-wrap' }}>{inv.notes}</p>
        </section>
      )}
      {inv.terms && (
        <section className="card">
          <h2>Terms and conditions</h2>
          <p style={{ whiteSpace: 'pre-wrap' }}>{inv.terms}</p>
        </section>
      )}
      {inv.showSignatures && (
        <section className="doc-signatures" aria-label="Signatures">
          <div>
            <span className="doc-sign-line" />
            Sales person{inv.salesPerson ? `: ${inv.salesPerson}` : ''}
          </div>
          <div>
            <span className="doc-sign-line" />
            Received by (name, signature, date)
          </div>
        </section>
      )}
      <footer className="muted small public-foot">
        {[inv.company.address, inv.company.phone, inv.company.email].filter(Boolean).join(' · ')}
        {inv.branding !== false && (
          <span className="public-brand">
            <span>Created with</span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="brand-footer-logo brand-footer-logo-light"
              src="/brand/logo.png"
              alt="Barakah Suite"
              width={73}
              height={18}
            />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="brand-footer-logo brand-footer-logo-dark"
              src="/brand/logo-white.png"
              alt="Barakah Suite"
              width={73}
              height={18}
            />
            <span>· The Ethical Finance Engine for MSMEs</span>
          </span>
        )}
      </footer>
    </main>
  );
}
