'use client';
import { Alert, Badge, Button } from '@barakah/ui';
import { useTranslations } from 'next-intl';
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
  entryId: string | null;
  entryNumber: string | null;
  receivedDate: string;
  receivedMilli: string;
  onHandMilli: string;
  manufactureDate: string | null;
  expiryDate: string;
  daysLeft: number;
  status: 'expired' | 'critical' | 'soon';
}

export function ExpiryAlert({ from = '/inventory' }: { from?: string }) {
  const { can, hasModule } = useSession();
  const t = useTranslations('expiry');
  const when = (l: Lot) =>
    l.daysLeft < 0
      ? t('expiredAgo', { count: -l.daysLeft })
      : l.daysLeft === 0
        ? t('today')
        : t('expiresIn', { count: l.daysLeft });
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
            {expired.length > 0 && t('expired', { count: expired.length })}
            {expired.length > 0 && soon > 0 && t('and')}
            {soon > 0 && t('soon', { count: soon })}
          </strong>{' '}
          {t('advice')}
        </p>
        <Button
          allowReadOnly
          small
          variant="ghost"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? t('hide') : t('show')}
        </Button>
        {open && (
          <div className="table-wrap">
            <table className="table compact">
              <caption className="visually-hidden">{t('caption')}</caption>
              <thead>
                <tr>
                  <th>{t('item')}</th>
                  <th>{t('received')}</th>
                  <th>{t('manufactured')}</th>
                  <th>{t('expiry')}</th>
                  <th className="num-col">{t('inStock')}</th>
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
                      {l.entryId && l.entryNumber ? (
                        <Link
                          className="link"
                          href={withFrom(`/inventory/entries/${l.entryId}`, from, 'inventory')}
                        >
                          {l.entryNumber}
                        </Link>
                      ) : (
                        t('stockIn')
                      )}{' '}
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
