'use client';
import { formatNaira } from '@barakah/ui';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { QuickSaleResult } from '@/lib/types';

const qty = (milli: string) => {
  const v = BigInt(milli);
  const f = (v % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return `${v / 1000n}${f ? `.${f}` : ''}`;
};

/**
 * The till receipt: who it was for, what was sold, how it was paid, and when. It is hidden on screen and is the only thing that
 * prints when the sale's "Print receipt" button is used (see the print rules in the shared styles).
 */
export function SaleReceipt({
  sale,
  methodLabel,
}: {
  sale: QuickSaleResult;
  methodLabel: Record<string, string>;
}) {
  const { state } = useSession();
  const brandQ = useApi<{ showBranding: boolean }>('/org/document-branding', undefined, {
    enabled: state.status === 'ready',
  });
  const branding = brandQ.data?.showBranding;
  const company = state.status === 'ready' ? (state.me.tenant?.name ?? '') : '';
  const inv = sale.invoice;
  const when = new Date().toLocaleString('en-NG', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Lagos',
  });
  return (
    <section className="sale-receipt" aria-label="Receipt to print">
      <header>
        <strong className="sale-receipt-company">{company}</strong>
        <div>Receipt {sale.receipt.number}</div>
        <div>{when}</div>
      </header>
      <dl>
        <dt>Customer</dt>
        <dd>{inv.contact.name}</dd>
        {sale.receipt.salesPerson && (
          <>
            <dt>Sales person</dt>
            <dd>{sale.receipt.salesPerson.name}</dd>
          </>
        )}
        <dt>Invoice</dt>
        <dd>{inv.number}</dd>
      </dl>
      <table>
        <thead>
          <tr>
            <th>Item</th>
            <th>Qty</th>
            <th>Price</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {inv.lines.map((l) => (
            <tr key={l.lineNo}>
              <td>{l.description}</td>
              <td>{qty(l.quantityMilli)}</td>
              <td>{formatNaira(l.unitPrice)}</td>
              <td>{formatNaira(l.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="sale-receipt-totals">
        {BigInt(inv.totals.discount) > 0n && (
          <>
            <dt>Discount</dt>
            <dd>-{formatNaira(inv.totals.discount)}</dd>
          </>
        )}
        {BigInt(inv.totals.vat) > 0n && (
          <>
            <dt>VAT</dt>
            <dd>{formatNaira(inv.totals.vat)}</dd>
          </>
        )}
        <dt>
          <strong>Total</strong>
        </dt>
        <dd>
          <strong>{formatNaira(inv.totals.total)}</strong>
        </dd>
        <dt>Paid by</dt>
        <dd>{methodLabel[sale.receipt.method] ?? sale.receipt.method}</dd>
        {sale.tendered && (
          <>
            <dt>Handed over</dt>
            <dd>{formatNaira(sale.tendered)}</dd>
          </>
        )}
        {sale.change && (
          <>
            <dt>Change</dt>
            <dd>{formatNaira(sale.change)}</dd>
          </>
        )}
      </dl>
      <footer>
        Thank you for your business.
        {branding !== false && (
          <span className="sale-receipt-brand">
            <span>Created with</span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="brand-footer-logo"
              src="/brand/logo.png"
              alt="Barakah Suite"
              width={65}
              height={16}
            />
          </span>
        )}
      </footer>
    </section>
  );
}
