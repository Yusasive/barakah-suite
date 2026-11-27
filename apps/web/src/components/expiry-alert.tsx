'use client';
import { Alert, Badge, Button } from '@barakah/ui';
import Link from 'next/link';
import { useState } from 'react';
import { withFrom } from '@/components/back-link';
import { showDate } from '@/lib/invoice-form';
import { fmtQty } from '@/lib/inventory-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

interface Lot {
  lineId: string;
  itemId: string;
  itemName: string;
  sku: string | null;
  unit: string | null;
  entryId: string;
  entryNumber: string;
  receivedDate: string;
  receivedMilli: string;
  onHandMilli: string;
  manufactureDate: string | null;
  expiryDate: string;
  daysLeft: number;
  status: 'expired' | 'critical' | 'soon';
}

const when = (l: Lot) =>
  l.daysLeft < 0
    ? `expired ${-l.daysLeft} day${l.daysLeft === -1 ? '' : 's'} ago`
    : l.daysLeft === 0
      ? 'expires today'
      : `expires in ${l.daysLeft} day${l.daysLeft === 1 ? '' : 's'}`;

/**
 * The standing reminder for consumables: stock received with an expiry date that has passed or falls within the next 30 days,
 * while the item is still in stock. It stays on the page until the stock is gone, so nobody has to remember to look.
 */
export function ExpiryAlert({ from = '/inventory' }: { from?: string }) {
  const { can, hasModule } = useSession();
  const enabled = hasModule('inventory') && can('inventory:item:read');
  const q = useApi<{ asOf: string; days: number; lots: Lot[] }>(
    '/inventory/reports/expiring',
    { days: '30' },
    { enabled },
  );
  const [open, setOpen] = useState(false);
  const lots = q.data?.lots ?? [];
  if (!enabled || lots.length === 0) return null;
  const expired = lots.filter((l) => l.status === 'expired');
  const soon = lots.length - expired.length;
  return (
    <Alert tone={expired.length ? 'danger' : 'warning'}>
      <div className="expiry-alert">
        <p>
          <strong>
            {expired.length > 0 &&
              `${expired.length} batch${expired.length === 1 ? ' has' : 'es have'} expired`}
            {expired.length > 0 && soon > 0 && ', and '}
            {soon > 0 &&
              `${soon} batch${soon === 1 ? '' : 'es'} expire${soon === 1 ? 's' : ''} within 30 days`}
          </strong>{' '}
          while still in stock. Sell or use them first, or take expired stock out with a stock
          issue.
        </p>
        <Button
          allowReadOnly
          small
          variant="ghost"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? 'Hide' : 'Show'} the batches
        </Button>
        {open && (
          <div className="table-wrap">
            <table className="table compact">
              <caption className="visually-hidden">Batches expiring or expired</caption>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Received</th>
                  <th>Manufactured</th>
                  <th>Expiry</th>
                  <th className="num-col">In stock now</th>
                </tr>
              </thead>
              <tbody>
                {lots.map((l) => (
                  <tr key={l.lineId}>
                    <td>
                      {l.itemName}
                      {l.sku ? <span className="muted small"> ({l.sku})</span> : null}
                    </td>
                    <td>
                      <Link
                        className="link"
                        href={withFrom(`/inventory/entries/${l.entryId}`, from, 'inventory')}
                      >
                        {l.entryNumber}
                      </Link>{' '}
                      <span className="muted small">{showDate(l.receivedDate)}</span>
                    </td>
                    <td>{l.manufactureDate ? showDate(l.manufactureDate) : '—'}</td>
                    <td>
                      {showDate(l.expiryDate)}{' '}
                      <Badge
                        tone={
                          l.status === 'expired'
                            ? 'danger'
                            : l.status === 'critical'
                              ? 'warning'
                              : 'info'
                        }
                      >
                        {when(l)}
                      </Badge>
                    </td>
                    <td className="num-col">
                      {fmtQty(l.onHandMilli)}
                      {l.unit ? ` ${l.unit}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Alert>
  );
}
