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
import { useRouter } from 'next/navigation';
import { use, useState } from 'react';
import { StepTrail } from '@/components/list-kit';
import { DeleteDraft } from '@/components/confirm';
import { api, apiFile, saveFile } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { milliText, toMilliExact } from '@/lib/quantity';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Waybill } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

export default function WaybillPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const q = useApi<Waybill>(`/accounting/waybills/${id}`);
  const act = useSubmit();
  const [panel, setPanel] = useState<'none' | 'deliver' | 'cancel'>('none');
  const [receiver, setReceiver] = useState('');
  const [phone, setPhone] = useState('');
  const [got, setGot] = useState<Record<number, string>>({});
  const [reason, setReason] = useState('');
  if (q.isPending) return <Skeleton lines={5} />;
  if (q.isError)
    return (
      <Alert tone="danger">
        {q.error.status === 404 ? 'That waybill was not found.' : q.error.message}
      </Alert>
    );
  const w = q.data;
  const edit = can('accounting:waybill:edit');
  const sent = w.status === 'dispatched';
  const run = (label: string, fn: () => Promise<void>) =>
    void act.run(async () => {
      await fn();
      await qc.invalidateQueries();
      toast(label);
    });
  const delivered = (l: Waybill['lines'][number]) => got[l.lineNo] ?? milliText(l.quantityMilli);
  const badLine = (l: Waybill['lines'][number]) => {
    const m = toMilliExact(delivered(l));
    return m === null || m > BigInt(l.quantityMilli);
  };
  const canConfirm = receiver.trim().length >= 2 && !w.lines.some(badLine);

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
            {w.status === 'draft' && edit && (
              <Button
                loading={act.pending}
                onClick={() =>
                  run(
                    'Waybill marked as packed',
                    async () =>
                      void (await api(`/accounting/waybills/${w.id}/pack`, {
                        method: 'POST',
                        body: {},
                      })),
                  )
                }
              >
                Mark as packed
              </Button>
            )}
            {(w.status === 'draft' || w.status === 'packed') && edit && (
              <Button
                variant={w.status === 'packed' ? 'primary' : 'secondary'}
                loading={act.pending}
                onClick={() =>
                  run(
                    'Waybill dispatched',
                    async () =>
                      void (await api(`/accounting/waybills/${w.id}/dispatch`, {
                        method: 'POST',
                        body: {},
                      })),
                  )
                }
              >
                Dispatch
              </Button>
            )}
            {sent && edit && <Button onClick={() => setPanel('deliver')}>Confirm delivery</Button>}
            {w.status !== 'cancelled' && can('accounting:waybill:export') && (
              <Button
                allowReadOnly
                variant="secondary"
                onClick={() =>
                  void act.run(async () => {
                    const f = await apiFile(`/accounting/waybills/${w.id}/pdf`);
                    saveFile(f.blob, f.fileName);
                  })
                }
              >
                {w.status === 'draft' ? 'Print draft (PDF)' : 'Print / download PDF'}
              </Button>
            )}
          </>
        }
      />
      {act.message && <Alert tone="danger">{act.message}</Alert>}
      {w.status === 'cancelled' && (
        <Alert tone="warning">
          This waybill was cancelled{w.cancelReason ? `: ${w.cancelReason}` : ''}.
        </Alert>
      )}

      <Modal
        open={panel === 'deliver'}
        onClose={() => setPanel('none')}
        title="Confirm delivery"
        wide
      >
        <>
          <p className="muted small">
            Say who received the goods and how much of each item arrived. If less arrived than was
            sent, the rest stays open to send again.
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
                  await api(`/accounting/waybills/${w.id}/deliver`, {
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
      <Modal open={panel === 'cancel'} onClose={() => setPanel('none')} title="Cancel this waybill">
        <>
          <p className="muted small">
            The goods count as not sent, so they can go out on another waybill.
          </p>
          <TextField
            label="Reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
          />
          <div className="modal-actions">
            <Button allowReadOnly variant="ghost" onClick={() => setPanel('none')}>
              Keep it
            </Button>
            <Button
              variant="danger"
              loading={act.pending}
              disabled={reason.trim().length < 3}
              onClick={() =>
                run('Waybill cancelled', async () => {
                  await api(`/accounting/waybills/${w.id}/cancel`, {
                    method: 'POST',
                    body: { reason: reason.trim() },
                  });
                  setPanel('none');
                })
              }
            >
              Cancel waybill
            </Button>
          </div>
        </>
      </Modal>

      <section className="approval-summary" aria-label="Summary">
        <div>
          <span className="muted small">Customer</span>
          <strong>
            <Link className="link" href={`/accounting/customers/${w.contact.id}`}>
              {w.contact.name}
            </Link>
          </strong>
        </div>
        {w.invoice && (
          <div>
            <span className="muted small">Invoice</span>
            <Link className="link" href={`/accounting/invoices/${w.invoice.id}`}>
              {w.invoice.number}
            </Link>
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
            <strong>{w.driver}</strong>
          </div>
        )}
        {w.receiver && (
          <div>
            <span className="muted small">Received by</span>
            <strong>
              {w.receiver.name}
              {w.receiver.phone ? `, ${w.receiver.phone}` : ''}
            </strong>
          </div>
        )}
      </section>
      {w.status !== 'cancelled' && (
        <Card>
          <StepTrail
            label="Where this waybill stands"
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
      <Card title="Items">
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
      {w.status !== 'cancelled' &&
        w.status !== 'delivered' &&
        w.status !== 'draft' &&
        edit &&
        panel === 'none' && (
          <Button variant="ghost" onClick={() => setPanel('cancel')}>
            Cancel waybill
          </Button>
        )}
      {w.status === 'draft' && can('accounting:waybill:delete') && (
        <DeleteDraft
          noun="waybill"
          onDelete={async () => {
            await api(`/accounting/waybills/${w.id}`, { method: 'DELETE' });
            await qc.invalidateQueries();
            toast('Draft deleted');
            router.push('/accounting/waybills');
          }}
        />
      )}
    </>
  );
}
