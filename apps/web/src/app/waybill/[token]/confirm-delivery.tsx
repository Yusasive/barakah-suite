'use client';
import { Alert, Button, Card, StatusBadge, TextField } from '@barakah/ui';
import { useState } from 'react';
import { API_URL } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { milliText, toMilliExact } from '@/lib/quantity';

export interface PublicWaybill {
  company: string;
  number: string | null;
  status: string;
  customer: string;
  dispatchDate: string | null;
  deliveryAddress: string | null;
  vehicle: string | null;
  driver: string | null;
  driverPhone: string | null;
  receiver: { name: string; receivedAt: string } | null;
  lines: Array<{
    lineNo: number;
    description: string;
    quantityMilli: string;
    deliveredMilli: string | null;
  }>;
}

export function ConfirmDelivery({ token, initial }: { token: string; initial: PublicWaybill }) {
  const [w, setW] = useState(initial);
  const [receiver, setReceiver] = useState('');
  const [phone, setPhone] = useState('');
  const [got, setGot] = useState<Record<number, string>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const awaiting = w.status === 'dispatched';
  const delivered = (l: PublicWaybill['lines'][number]) =>
    got[l.lineNo] ?? milliText(l.quantityMilli);
  const badLine = (l: PublicWaybill['lines'][number]) => {
    const m = toMilliExact(delivered(l));
    return m === null || m > BigInt(l.quantityMilli);
  };
  const canConfirm = receiver.trim().length >= 2 && !w.lines.some(badLine) && !pending;

  const confirm = async () => {
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/public/waybills/${encodeURIComponent(token)}/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          receiverName: receiver.trim(),
          ...(phone.trim() ? { receiverPhone: phone.trim() } : {}),
          lines: w.lines.map((l) => ({ lineNo: l.lineNo, delivered: delivered(l).trim() })),
        }),
      });
      const body = (await res.json().catch(() => null)) as
        | (PublicWaybill & { title?: string; detail?: string })
        | null;
      if (!res.ok)
        throw new Error(
          body?.detail ?? body?.title ?? 'Delivery could not be confirmed. Try again.',
        );
      setW(body as PublicWaybill);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Delivery could not be confirmed. Try again.');
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <section className="public-hero">
        <div>
          <h1>Waybill {w.number ?? ''}</h1>
          <p className="sub">For {w.customer}</p>
          <div className="public-status">
            <StatusBadge status={w.status} />
            {w.dispatchDate && <span className="small">Sent on {showDate(w.dispatchDate)}</span>}
          </div>
        </div>
      </section>

      {(w.driver || w.vehicle) && (
        <Card>
          <dl className="kv">
            {w.driver && (
              <>
                <dt>Driver</dt>
                <dd>
                  {w.driver}
                  {w.driverPhone ? (
                    <>
                      ,{' '}
                      <a className="link" href={`tel:${w.driverPhone.replace(/\s+/g, '')}`}>
                        {w.driverPhone}
                      </a>
                    </>
                  ) : null}
                </dd>
              </>
            )}
            {w.vehicle && (
              <>
                <dt>Vehicle</dt>
                <dd>{w.vehicle}</dd>
              </>
            )}
            {w.deliveryAddress && (
              <>
                <dt>Deliver to</dt>
                <dd>{w.deliveryAddress}</dd>
              </>
            )}
          </dl>
        </Card>
      )}

      {!awaiting && w.receiver && (
        <Alert tone="success" live>
          Received by {w.receiver.name}. Thank you, the business has been told.
        </Alert>
      )}
      {!awaiting && !w.receiver && (
        <Alert tone="info">
          This waybill is not out for delivery, so there is nothing to confirm.
        </Alert>
      )}

      <Card title={awaiting ? 'Confirm delivery' : 'What was delivered'}>
        {awaiting && (
          <p className="muted small">
            Enter your name and how much of each item you received. If less arrived than was sent,
            the business sees what is still to come.
          </p>
        )}
        {awaiting && (
          <div className="form-grid">
            <TextField
              label="Received by"
              value={receiver}
              onChange={(e) => setReceiver(e.target.value)}
              autoComplete="name"
              required
            />
            <TextField
              label="Your phone (optional)"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              autoComplete="tel"
            />
          </div>
        )}
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Items on this waybill">
          <table className="table">
            <thead>
              <tr>
                <th>Item</th>
                <th className="num-col">Sent</th>
                <th>Received</th>
              </tr>
            </thead>
            <tbody>
              {w.lines.map((l) => (
                <tr key={l.lineNo}>
                  <td>{l.description}</td>
                  <td className="num-col">{milliText(l.quantityMilli)}</td>
                  <td>
                    {awaiting ? (
                      <>
                        <input
                          className="input"
                          inputMode="decimal"
                          aria-label={`Received, ${l.description}`}
                          value={delivered(l)}
                          onChange={(e) => setGot((x) => ({ ...x, [l.lineNo]: e.target.value }))}
                          aria-invalid={badLine(l) || undefined}
                          style={{ inlineSize: 100 }}
                        />
                        {badLine(l) && (
                          <small
                            role="alert"
                            style={{ color: 'var(--danger-text)', display: 'block' }}
                          >
                            Not more than {milliText(l.quantityMilli)}.
                          </small>
                        )}
                      </>
                    ) : l.deliveredMilli === null ? (
                      '—'
                    ) : (
                      milliText(l.deliveredMilli)
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        {awaiting && (
          <div className="modal-actions">
            <Button loading={pending} disabled={!canConfirm} onClick={() => void confirm()}>
              Confirm delivery
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}
