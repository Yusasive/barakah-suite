'use client';
import {
  Alert,
  Button,
  Card,
  Modal,
  PageHead,
  Skeleton,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { use, useState } from 'react';
import { StepTrail } from '@/components/list-kit';
import { api, apiFile, saveFile } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { milliText, toMilliExact } from '@/lib/quantity';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Waybill } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

interface EmployeeOption {
  id: string;
  fullName: string;
  phone: string | null;
}

interface RecentDrivers {
  drivers: Array<{ name: string; phone: string | null; vehicle: string | null }>;
  vehicles: string[];
}

export default function InventoryWaybillDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const q = useApi<Waybill>(`/inventory/waybills/${id}`);
  const staff = useApi<{ employees: EmployeeOption[] }>(
    '/hr/employees',
    { limit: 200 },
    { enabled: can('hr:employee:read') },
  );
  const recent = useApi<RecentDrivers>('/inventory/waybills/recent-drivers', undefined, {
    enabled: can('inventory:stock_entry:create'),
  });
  const act = useSubmit();
  const [panel, setPanel] = useState<'none' | 'pack' | 'dispatch' | 'deliver'>('none');
  const [driver, setDriver] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [receiver, setReceiver] = useState('');
  const [phone, setPhone] = useState('');
  const [got, setGot] = useState<Record<number, string>>({});

  if (q.isPending) return <Skeleton lines={5} />;
  if (q.isError)
    return (
      <Alert tone="danger">
        {q.error.status === 404 ? 'That waybill was not found.' : q.error.message}
      </Alert>
    );

  const w = q.data;
  const canOperate = can('inventory:stock_entry:create');
  const canOpenCustomer = can('accounting:contact:read');
  const canOpenInvoice = can('accounting:invoice:read');
  const sent = w.status === 'dispatched';

  // Drivers already used on a waybill, then staff not yet used: picking one fills in their phone and last vehicle.
  const pastDrivers = recent.data?.drivers ?? [];
  const known = new Map<string, { name: string; phone: string | null; vehicle: string | null }>();
  for (const d of pastDrivers) known.set(d.name.trim().toLowerCase(), d);
  for (const e of staff.data?.employees ?? []) {
    const name = e.fullName?.trim();
    if (name && !known.has(name.toLowerCase()))
      known.set(name.toLowerCase(), { name, phone: e.phone, vehicle: null });
  }
  const driverOptions = [...known.values()];
  const vehicleOptions = recent.data?.vehicles ?? [];
  const pickDriver = (value: string) => {
    setDriver(value);
    const hit = known.get(value.trim().toLowerCase());
    if (!hit) return;
    if (hit.phone) setDriverPhone(hit.phone);
    if (hit.vehicle) setVehicle((v) => v || hit.vehicle!);
  };
  // the waybill's own details first; otherwise the driver used last, so the usual run needs no typing
  const fillDriver = () => {
    const last = w.driver ? undefined : pastDrivers[0];
    setDriver(w.driver ?? last?.name ?? '');
    setVehicle(w.vehicle ?? last?.vehicle ?? '');
    setDriverPhone(
      w.driverPhone ??
        (w.driver ? (known.get(w.driver.trim().toLowerCase())?.phone ?? '') : (last?.phone ?? '')),
    );
  };
  const openPack = () => {
    fillDriver();
    setPanel('pack');
  };
  const openDispatch = () => {
    fillDriver();
    setPanel('dispatch');
  };

  const run = (label: string, fn: () => Promise<void>) =>
    void act.run(async () => {
      await fn();
      await qc.invalidateQueries();
      toast(label, 'success');
    });

  const delivered = (l: Waybill['lines'][number]) => got[l.lineNo] ?? milliText(l.quantityMilli);
  const badLine = (l: Waybill['lines'][number]) => {
    const m = toMilliExact(delivered(l));
    return m === null || m > BigInt(l.quantityMilli);
  };
  const canConfirm = receiver.trim().length >= 2 && !w.lines.some(badLine);
  const canConfirmDispatch = driver.trim().length >= 2 && vehicle.trim().length >= 2;

  return (
    <>
      <PageHead
        title={
          w.number
            ? `Waybill ${w.number}`
            : w.status === 'packed'
              ? 'Packed waybill'
              : 'Draft waybill'
        }
        sub={w.contact.name}
        actions={
          <>
            <StatusBadge status={w.status} />
            {w.status === 'draft' && canOperate && (
              <Button loading={act.pending} onClick={openPack}>
                Mark as packed
              </Button>
            )}
            {w.status === 'packed' && canOperate && (
              <Button loading={act.pending} onClick={openDispatch}>
                Dispatch
              </Button>
            )}
            {sent && canOperate && (
              <Button onClick={() => setPanel('deliver')}>Confirm delivery</Button>
            )}
            {w.status !== 'cancelled' && (
              <Button
                allowReadOnly
                variant="secondary"
                onClick={() =>
                  void act.run(async () => {
                    const f = await apiFile(`/inventory/waybills/${w.id}/pdf`);
                    saveFile(f.blob, f.fileName);
                  })
                }
              >
                {w.status === 'draft'
                  ? 'Print draft (PDF)'
                  : w.status === 'packed'
                    ? 'Print packing list (PDF)'
                    : 'Print / download PDF'}
              </Button>
            )}
          </>
        }
      />

      {w.status === 'cancelled' && (
        <Alert tone="warning">
          This waybill was cancelled{w.cancelReason ? `: ${w.cancelReason}` : ''}.
        </Alert>
      )}

      <datalist id="waybill-driver-options">
        {driverOptions.map((d) => (
          <option key={d.name} value={d.name}>
            {[d.phone, d.vehicle].filter(Boolean).join(' · ') || undefined}
          </option>
        ))}
      </datalist>
      <datalist id="waybill-vehicle-options">
        {vehicleOptions.map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>

      <Modal open={panel === 'pack'} onClose={() => setPanel('none')} title="Mark goods as packed">
        <div style={{ display: 'grid', gap: 16 }}>
          <p className="muted small">
            Confirm the items listed on this waybill have been picked and packed. You can assign the
            driver and vehicle number now or when dispatching.
          </p>
          <div className="form-grid">
            <TextField
              label="Driver (optional)"
              list="waybill-driver-options"
              value={driver}
              onChange={(e) => pickDriver(e.target.value)}
              placeholder="Select staff or type driver name"
            />
            <TextField
              label="Vehicle number (optional)"
              value={vehicle}
              onChange={(e) => setVehicle(e.target.value)}
              list="waybill-vehicle-options"
              placeholder="e.g. KMC-299VK"
            />
            <TextField
              label="Driver's phone (optional)"
              type="tel"
              value={driverPhone}
              onChange={(e) => setDriverPhone(e.target.value)}
              placeholder="e.g. 0803 123 4567"
            />
          </div>
          <div className="modal-actions">
            <Button allowReadOnly variant="ghost" onClick={() => setPanel('none')}>
              Cancel
            </Button>
            <Button
              loading={act.pending}
              onClick={() =>
                run('Waybill marked as packed', async () => {
                  await api(`/inventory/waybills/${w.id}/pack`, {
                    method: 'POST',
                    body: {
                      ...(driver.trim() ? { driver: driver.trim() } : {}),
                      ...(vehicle.trim() ? { vehicle: vehicle.trim() } : {}),
                      ...(driverPhone.trim() ? { driverPhone: driverPhone.trim() } : {}),
                    },
                  });
                  setPanel('none');
                })
              }
            >
              Confirm packed
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={panel === 'dispatch'} onClose={() => setPanel('none')} title="Dispatch waybill">
        <div style={{ display: 'grid', gap: 16 }}>
          <p className="muted small">
            Select or enter the driver and add the vehicle number before releasing the goods for
            delivery.
          </p>
          <div className="form-grid">
            <TextField
              label="Driver"
              list="waybill-driver-options"
              value={driver}
              onChange={(e) => pickDriver(e.target.value)}
              placeholder="Select staff or type driver name"
              required
            />
            <TextField
              label="Vehicle number"
              value={vehicle}
              onChange={(e) => setVehicle(e.target.value)}
              list="waybill-vehicle-options"
              placeholder="e.g. KMC-299VK"
              required
            />
            <TextField
              label="Driver's phone"
              type="tel"
              value={driverPhone}
              onChange={(e) => setDriverPhone(e.target.value)}
              placeholder="e.g. 0803 123 4567"
              hint="Printed on the waybill so the customer can call the driver."
            />
          </div>
          <div className="modal-actions">
            <Button allowReadOnly variant="ghost" onClick={() => setPanel('none')}>
              Cancel
            </Button>
            <Button
              loading={act.pending}
              disabled={!canConfirmDispatch}
              onClick={() =>
                run('Waybill dispatched', async () => {
                  await api(`/inventory/waybills/${w.id}/dispatch`, {
                    method: 'POST',
                    body: {
                      driver: driver.trim(),
                      vehicle: vehicle.trim(),
                      ...(driverPhone.trim() ? { driverPhone: driverPhone.trim() } : {}),
                    },
                  });
                  setPanel('none');
                })
              }
            >
              Confirm dispatch
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={panel === 'deliver'}
        onClose={() => setPanel('none')}
        title="Confirm delivery"
        wide
      >
        <>
          <p className="muted small">
            Record who received the goods and how much of each item arrived. If less arrived than
            was sent, the rest stays open to send again.
          </p>
          <div className="form-grid">
            <TextField
              label="Received by"
              value={receiver}
              onChange={(e) => setReceiver(e.target.value)}
              required
            />
            <TextField
              label="Their phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
          <div
            className="table-wrap stack"
            tabIndex={0}
            role="region"
            aria-label="Quantities received"
          >
            <table className="table">
              <caption className="visually-hidden">Quantities received</caption>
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
                      <input
                        className="input"
                        inputMode="decimal"
                        aria-label={`Received, line ${l.lineNo}`}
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
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="modal-actions">
            <Button allowReadOnly variant="ghost" onClick={() => setPanel('none')}>
              Not yet
            </Button>
            <Button
              loading={act.pending}
              disabled={!canConfirm}
              onClick={() =>
                run('Delivery confirmed', async () => {
                  await api(`/inventory/waybills/${w.id}/deliver`, {
                    method: 'POST',
                    body: {
                      receiverName: receiver.trim(),
                      ...(phone.trim() ? { receiverPhone: phone.trim() } : {}),
                      lines: w.lines.map((l) => ({
                        lineNo: l.lineNo,
                        delivered: delivered(l).trim(),
                      })),
                    },
                  });
                  setPanel('none');
                })
              }
            >
              Confirm delivery
            </Button>
          </div>
        </>
      </Modal>

      <section className="approval-summary" aria-label="Summary">
        <div>
          <span className="muted small">Customer</span>
          <strong>
            {canOpenCustomer ? (
              <Link className="link" href={`/accounting/customers/${w.contact.id}`}>
                {w.contact.name}
              </Link>
            ) : (
              w.contact.name
            )}
          </strong>
        </div>
        {w.invoice && (
          <div>
            <span className="muted small">Invoice</span>
            {canOpenInvoice ? (
              <Link className="link" href={`/accounting/invoices/${w.invoice.id}`}>
                {w.invoice.number}
              </Link>
            ) : (
              <strong>{w.invoice.number}</strong>
            )}
          </div>
        )}
        {w.dispatchDate && (
          <div>
            <span className="muted small">Sent</span>
            <strong>{showDate(w.dispatchDate)}</strong>
          </div>
        )}
        {w.deliveryAddress && (
          <div>
            <span className="muted small">Deliver to</span>
            <strong>{w.deliveryAddress}</strong>
          </div>
        )}
        {w.vehicle && (
          <div>
            <span className="muted small">Vehicle</span>
            <strong>{w.vehicle}</strong>
          </div>
        )}
        {w.driver && (
          <div>
            <span className="muted small">Driver</span>
            <strong>
              {w.driver}
              {w.driverPhone ? (
                <>
                  ,{' '}
                  <a className="link" href={`tel:${w.driverPhone.replace(/\s+/g, '')}`}>
                    {w.driverPhone}
                  </a>
                </>
              ) : null}
            </strong>
          </div>
        )}
        {w.receiver && (
          <div>
            <span className="muted small">Received by</span>
            <strong>
              {w.receiver.name}
              {w.receiver.phone ? `, ${w.receiver.phone}` : ''}
            </strong>
            {w.receiver.byScan && (
              <span className="muted small">Confirmed by the receiver from the QR code</span>
            )}
          </div>
        )}
      </section>

      {w.status !== 'cancelled' && (
        <Card>
          <StepTrail
            label="Goods movement"
            steps={['Draft', 'Packed', 'Dispatched', 'Delivered']}
            at={
              w.status === 'draft'
                ? 0
                : w.status === 'packed'
                  ? 1
                  : w.status === 'delivered'
                    ? 3
                    : 2
            }
          />
        </Card>
      )}

      <Card title="Goods to pack & dispatch">
        <div
          className="table-wrap stack lines"
          tabIndex={0}
          role="region"
          aria-label="Waybill items"
        >
          <table className="table">
            <caption className="visually-hidden">Waybill items</caption>
            <thead>
              <tr>
                <th>#</th>
                <th>Description</th>
                <th className="num-col">Sent</th>
                <th className="num-col">Delivered</th>
              </tr>
            </thead>
            <tbody>
              {w.lines.map((l) => (
                <tr key={l.lineNo}>
                  <td>{l.lineNo}</td>
                  <td>{l.description}</td>
                  <td className="num-col">{milliText(l.quantityMilli)}</td>
                  <td className="num-col">
                    {l.deliveredMilli === null ? '—' : milliText(l.deliveredMilli)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {w.notes && (
          <p className="muted" style={{ whiteSpace: 'pre-wrap' }}>
            {w.notes}
          </p>
        )}
      </Card>
    </>
  );
}
