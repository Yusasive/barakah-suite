'use client';
import {
  Alert,
  Button,
  buttonClass,
  Card,
  formatNaira,
  Modal,
  Money,
  PageHead,
  Skeleton,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { ApprovalBanner } from '@/components/approval-banner';
import { ApprovalTrail } from '@/components/approval-trail';
import { Attachments } from '@/components/attachments';
import { useRouter } from 'next/navigation';
import { use, useState } from 'react';
import { DeleteDraft } from '@/components/confirm';
import { api } from '@/lib/api';
import { bpToPercent, showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Bill } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

const qty = (milli: string) => {
  const v = BigInt(milli);
  const f = (v % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return `${v / 1000n}${f ? `.${f}` : ''}`;
};

export default function BillPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const q = useApi<Bill>(`/accounting/bills/${id}`);
  const act = useSubmit();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  if (q.isPending) return <Skeleton lines={6} />;
  if (q.isError)
    return (
      <Alert tone="danger">
        {q.error.status === 404 ? 'That bill was not found.' : q.error.message}
      </Alert>
    );
  const b = q.data;
  // A bill drafted while approval is on: submitted with its documents, approved by someone else, and posted by that approval.
  const gated = b.status === 'draft' && Boolean(b.workflowId);
  const withAuthor = !gated || ['draft', 'changes_requested'].includes(b.approval ?? 'draft');
  const owing = ['open', 'partially_paid', 'overdue'].includes(b.status);
  const payHref = `/accounting/supplier-payments/new?contactId=${b.contact.id}&amount=${b.outstanding}`;
  const run = (label: string, fn: () => Promise<void>) =>
    void act.run(async () => {
      await fn();
      await qc.invalidateQueries();
      toast(label);
    });

  return (
    <>
      <PageHead
        title={b.number ? `Bill ${b.number}` : 'Draft bill'}
        sub={`${b.contact.name}${b.supplierRef ? ` · their ref ${b.supplierRef}` : ''}`}
        actions={
          <>
            <StatusBadge status={gated && b.approval ? b.approval : b.status} />
            {gated && b.workflowId && !withAuthor && (
              <Link className={buttonClass('secondary')} href={`/approvals/${b.workflowId}`}>
                Open approval request
              </Link>
            )}
            {gated && withAuthor && can('accounting:bill:create') && (
              <Button
                loading={act.pending}
                onClick={() =>
                  run(
                    'Submitted for approval',
                    async () =>
                      void (await api(`/workflow/instances/${b.workflowId}/submit`, {
                        method: 'POST',
                        body: {},
                      })),
                  )
                }
              >
                Submit for approval
              </Button>
            )}
            {b.status === 'draft' && withAuthor && can('accounting:bill:edit') && (
              <Link className={buttonClass('secondary')} href={`/accounting/bills/${b.id}/edit`}>
                Edit
              </Link>
            )}
            {b.status === 'draft' && !gated && can('accounting:bill:approve') && (
              <Button
                loading={act.pending}
                onClick={() =>
                  run(
                    'Bill recorded',
                    async () =>
                      void (await api(`/accounting/bills/${b.id}/post`, {
                        method: 'POST',
                        body: {},
                      })),
                  )
                }
              >
                Record bill
              </Button>
            )}
            {b.status !== 'draft' && b.status !== 'cancelled' && can('accounting:bill:create') && (
              <Link
                className={buttonClass('secondary')}
                href={`/accounting/supplier-credit-notes/new?billId=${b.id}`}
              >
                Supplier credit note
              </Link>
            )}
            {owing && can('accounting:payment:create') && (
              <Link className={buttonClass('primary')} href={payHref}>
                Pay this bill
              </Link>
            )}
          </>
        }
      />
      {act.message && <Alert tone="danger">{act.message}</Alert>}
      {gated && <ApprovalBanner kind="bill" approval={b.approval ?? null} />}
      {b.status === 'cancelled' && (
        <Alert tone="warning">
          This bill was cancelled{b.cancelReason ? `: ${b.cancelReason}` : ''}. It stays on record.
        </Alert>
      )}
      <Modal open={cancelling} onClose={() => setCancelling(false)} title="Cancel this bill">
        <>
          <p className="muted small">
            The bill is reversed in the books and stays on record. This cannot be done once a
            payment has been applied to it.
          </p>
          <TextField
            label="Reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
          />
          <div className="modal-actions">
            <Button allowReadOnly variant="ghost" onClick={() => setCancelling(false)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              loading={act.pending}
              disabled={reason.trim().length < 3}
              onClick={() =>
                run('Bill cancelled', async () => {
                  await api(`/accounting/bills/${b.id}/cancel`, {
                    method: 'POST',
                    body: { reason: reason.trim() },
                  });
                  setCancelling(false);
                })
              }
            >
              Cancel bill
            </Button>
          </div>
        </>
      </Modal>

      <div className="cols-3-1">
        <Card>
          <dl className="kv">
            <>
              <dt>Supplier</dt>
              <dd>
                <Link className="link" href={`/accounting/suppliers/${b.contact.id}`}>
                  {b.contact.name}
                </Link>
              </dd>
            </>
            <>
              <dt>Bill date</dt>
              <dd>{showDate(b.billDate)}</dd>
            </>
            <>
              <dt>Due date</dt>
              <dd>{showDate(b.dueDate)}</dd>
            </>
            {b.payableAccount && (
              <>
                <dt>Owed through</dt>
                <dd>
                  {b.payableAccount.code} {b.payableAccount.name}, against {b.contact.name}.{' '}
                  <Link className="link" href="/accounting/reports?r=payables-ageing">
                    See all payables
                  </Link>
                </dd>
              </>
            )}
          </dl>
          <div
            className="table-wrap stack lines"
            tabIndex={0}
            role="region"
            aria-label="Bill items"
          >
            <table className="table">
              <caption className="visually-hidden">Bill items</caption>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Description</th>
                  <th>Cost account</th>
                  <th className="num-col">Qty</th>
                  <th className="num-col">Price</th>
                  <th className="num-col">VAT</th>
                  <th className="num-col">Amount</th>
                </tr>
              </thead>
              <tbody>
                {b.lines.map((l) => (
                  <tr key={l.lineNo}>
                    <td>{l.lineNo}</td>
                    <td>{l.description}</td>
                    <td>
                      {l.account.code} {l.account.name}
                    </td>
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
          {b.notes && (
            <p className="muted" style={{ whiteSpace: 'pre-wrap' }}>
              {b.notes}
            </p>
          )}
        </Card>
        <div>
          <Card className="totals">
            <dl>
              <div>
                <dt>Subtotal</dt>
                <dd className="money">{formatNaira(b.totals.gross)}</dd>
              </div>
              {b.totals.discount !== '0' && (
                <div>
                  <dt>Discount</dt>
                  <dd className="money">-{formatNaira(b.totals.discount)}</dd>
                </div>
              )}
              <div>
                <dt>VAT</dt>
                <dd className="money">{formatNaira(b.totals.vat)}</dd>
              </div>
              <div className="grand">
                <dt>Total</dt>
                <dd className="money">{formatNaira(b.totals.total)}</dd>
              </div>
              {b.status !== 'draft' && b.status !== 'cancelled' && (
                <>
                  <div>
                    <dt>Paid or credited</dt>
                    <dd className="money">{formatNaira(b.settled)}</dd>
                  </div>
                  <div className="grand">
                    <dt>Still unpaid</dt>
                    <dd className="money" data-testid="unpaid">
                      {formatNaira(b.outstanding)}
                    </dd>
                  </div>
                </>
              )}
            </dl>
          </Card>
          <Attachments type="bill" id={b.id} canAdd={can('accounting:bill:edit')} />
          <ApprovalTrail workflowId={b.workflowId ?? null} />
          {b.payments.length > 0 && (
            <Card title="Payments and credits">
              <ul className="list">
                {b.payments.map((p) => (
                  <li key={`${p.type}-${p.id}-${p.at}`}>
                    <span>
                      {p.type === 'payment' ? (
                        'Payment'
                      ) : (
                        <Link className="link" href={`/accounting/supplier-credit-notes/${p.id}`}>
                          Credit note
                        </Link>
                      )}{' '}
                      · {showDate(p.at)}
                    </span>
                    <Money kobo={p.amount} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {owing && can('accounting:bill:approve') && !cancelling && (
            <Button variant="ghost" onClick={() => setCancelling(true)}>
              Cancel bill
            </Button>
          )}
          {b.status === 'draft' && can('accounting:bill:delete') && (
            <DeleteDraft
              noun="bill"
              onDelete={async () => {
                await api(`/accounting/bills/${b.id}`, { method: 'DELETE' });
                await qc.invalidateQueries();
                toast('Draft deleted');
                router.push('/accounting/bills');
              }}
            />
          )}
        </div>
      </div>
    </>
  );
}
