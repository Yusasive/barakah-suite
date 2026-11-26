'use client';
import {
  Alert,
  Button,
  Card,
  PageHead,
  SelectField,
  Skeleton,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useState } from 'react';
import { api } from '@/lib/api';
import { milliText, toMilliExact } from '@/lib/quantity';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { ContactLocation, DeliveryStatus, InvoiceRow, Waybill } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

function NewWaybill() {
  const { can } = useSession();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const [invoiceId, setInvoiceId] = useState(useSearchParams().get('invoiceId') ?? '');
  const invoices = useApi<{ invoices: InvoiceRow[] }>('/accounting/invoices', { limit: 200 });
  const status = useApi<DeliveryStatus>(`/accounting/invoices/${invoiceId}/deliveries`, undefined, {
    enabled: Boolean(invoiceId),
  });
  const [qty, setQty] = useState<Record<number, string>>({});
  const [address, setAddress] = useState('');
  const [locationId, setLocationId] = useState('');
  const contactId = invoices.data?.invoices.find((i) => i.id === invoiceId)?.contact.id;
  const locations = useApi<{ locations: ContactLocation[] }>(
    `/accounting/contacts/${contactId}/locations`,
    undefined,
    { enabled: Boolean(contactId) },
  );
  const [vehicle, setVehicle] = useState('');
  const [driver, setDriver] = useState('');
  const [notes, setNotes] = useState('');
  const [tried, setTried] = useState(false);
  const s = useSubmit();
  if (!can('accounting:waybill:create'))
    return (
      <Alert tone="warning">
        You do not have permission to make waybills. Ask the owner or an administrator.
      </Alert>
    );
  const lines = status.data?.lines ?? [];
  const asked = (l: DeliveryStatus['lines'][number]) =>
    qty[l.lineNo] ?? milliText(l.remainingMilli);
  const problem = (l: DeliveryStatus['lines'][number]): string | null => {
    const t = asked(l);
    if (toMilliExact(t) === 0n || t === '') return null; // not sending this line
    const milli = toMilliExact(t);
    if (milli === null) return 'Use a number with up to three decimals.';
    return milli > BigInt(l.remainingMilli)
      ? `Only ${milliText(l.remainingMilli)} left to send.`
      : null;
  };
  const chosen = lines.filter((l) => asked(l).trim() !== '' && toMilliExact(asked(l)) !== 0n);
  const invalid = chosen.some((l) => problem(l) !== null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!invoiceId || chosen.length === 0 || invalid) return;
    void s.run(async () => {
      const w = await api<Waybill>('/accounting/waybills', {
        method: 'POST',
        body: {
          invoiceId,
          ...(locationId ? { locationId } : {}),
          ...(address.trim() ? { deliveryAddress: address.trim() } : {}),
          ...(vehicle.trim() ? { vehicle: vehicle.trim() } : {}),
          ...(driver.trim() ? { driver: driver.trim() } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          lines: chosen.map((l) => ({
            invoiceLineNo: l.lineNo,
            description: l.description,
            quantity: asked(l).trim(),
          })),
        },
      });
      await qc.invalidateQueries();
      toast('Waybill saved as a draft');
      router.push(`/accounting/waybills/${w.id}`);
    });
  };
  const issued =
    invoices.data?.invoices.filter((i) =>
      ['submitted', 'partially_paid', 'paid', 'overdue'].includes(i.status),
    ) ?? [];
  return (
    <>
      <PageHead
        title="New waybill"
        sub="Choose the invoice and how much of each item is going out now."
      />
      <Card>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <form onSubmit={submit} noValidate>
          <div className="form-grid">
            <SelectField
              label="Invoice"
              value={invoiceId}
              onChange={(e) => {
                setInvoiceId(e.target.value);
                setQty({});
                setLocationId('');
              }}
              required
              error={tried && !invoiceId ? 'Choose the invoice these goods are for.' : undefined}
            >
              <option value="">Choose an invoice…</option>
              {issued.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.number} · {i.contact.name}
                </option>
              ))}
            </SelectField>
            {(locations.data?.locations.length ?? 0) > 0 && (
              <SelectField
                label="Deliver to location"
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
                hint="The customer’s site. Its address is used unless you type one below."
              >
                <option value="">The invoice’s address</option>
                {locations.data!.locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                    {l.address ? ` — ${l.address}` : ''}
                  </option>
                ))}
              </SelectField>
            )}
            <TextField
              label="Delivery address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
            <TextField
              label="Vehicle"
              value={vehicle}
              onChange={(e) => setVehicle(e.target.value)}
            />
            <TextField label="Driver" value={driver} onChange={(e) => setDriver(e.target.value)} />
          </div>
          {invoiceId && status.isPending && <Skeleton lines={3} />}
          {status.isError && <Alert tone="danger">{status.error.message}</Alert>}
          {status.data && (
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Goods to send">
              <table className="table">
                <caption className="visually-hidden">Goods to send</caption>
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="num-col">Sold</th>
                    <th className="num-col">Left to send</th>
                    <th>Sending now</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.lineNo}>
                      <td>{l.description}</td>
                      <td className="num-col">{milliText(l.invoicedMilli)}</td>
                      <td className="num-col">{milliText(l.remainingMilli)}</td>
                      <td>
                        <input
                          className="input"
                          inputMode="decimal"
                          aria-label={`Sending now, line ${l.lineNo}`}
                          value={asked(l)}
                          onChange={(e) => setQty((x) => ({ ...x, [l.lineNo]: e.target.value }))}
                          style={{ inlineSize: 100 }}
                          disabled={l.remainingMilli === '0'}
                        />
                        {problem(l) && (
                          <small
                            role="alert"
                            style={{ color: 'var(--danger-text)', display: 'block' }}
                          >
                            {problem(l)}
                          </small>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {tried && invoiceId && chosen.length === 0 && (
            <Alert tone="danger">Choose at least one item to send.</Alert>
          )}
          <TextAreaField
            label="Notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={500}
          />
          <div className="form-actions submit-first">
            <Button type="submit" loading={s.pending}>
              Save waybill
            </Button>
            <Link className="btn btn-ghost" href="/accounting/waybills">
              Cancel
            </Link>
          </div>
        </form>
      </Card>
    </>
  );
}

export default function NewWaybillPage() {
  return (
    <Suspense fallback={null}>
      <NewWaybill />
    </Suspense>
  );
}
