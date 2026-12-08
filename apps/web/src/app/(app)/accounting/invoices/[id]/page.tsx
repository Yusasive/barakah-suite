'use client';
import { PaymentMethodSelect, type PickedMethod } from '@/components/payment-method-select';
import {
  Alert,
  Button,
  buttonClass,
  Card,
  formatNaira,
  Modal,
  Money,
  PageHead,
  parseNairaToKobo,
  Skeleton,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { ApprovalBanner } from '@/components/approval-banner';
import { InlineApproveButton } from '@/components/approval-actions';
import { ApprovalTrail } from '@/components/approval-trail';
import { Attachments } from '@/components/attachments';
import { useRouter } from 'next/navigation';
import { type FormEvent, use, useRef, useState, useCallback } from 'react';
import { BankSelect } from '@/components/bank-select';
import { DeleteDraft } from '@/components/confirm';
import { api, apiFile, newIdempotencyKey, saveFile } from '@/lib/api';
import { bpToPercent, lagosToday, showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Invoice } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';
import { whatsappUrl } from '@/lib/whatsapp';

const qty = (milli: string) => {
  const v = BigInt(milli);
  const f = (v % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return `${v / 1000n}${f ? `.${f}` : ''}`;
};
export default function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const q = useApi<Invoice>(`/accounting/invoices/${id}`);
  const act = useSubmit();
  const [panel, setPanel] = useState<'none' | 'pay' | 'cancel' | 'share'>('none');
  const [shareUrl, setShareUrl] = useState('');
  const refresh = () => qc.invalidateQueries();
  const buildWhatsAppLink = (url: string, invObj: Invoice) => {
    const msg = [
      `Hello ${invObj.contact.name},`,
      `Invoice ${invObj.number ?? 'draft'} (Total: ${formatNaira(invObj.totals.total)}, Balance due: ${formatNaira(invObj.outstanding)}).`,
      `View or download PDF: ${url}`,
    ].join('\n');
    return whatsappUrl(invObj.contact.phone, msg);
  };
  // Sends the PDF itself, through the phone's or computer's share sheet (WhatsApp, email...).
  // Where a browser cannot share files, it downloads the PDF to attach by hand.
  const sharePdf = (invObj: Invoice, url: string) =>
    act.run(async () => {
      const f = await apiFile(`/accounting/invoices/${invObj.id}/pdf`);
      const file = new File([f.blob], f.fileName, { type: 'application/pdf' });
      const text = [
        `Hello ${invObj.contact.name},`,
        `Invoice ${invObj.number ?? 'draft'} (Total: ${formatNaira(invObj.totals.total)}, Balance due: ${formatNaira(invObj.outstanding)}).`,
        ...(url ? [`View online: ${url}`] : []),
      ].join('\n');
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            files: [file],
            title: `Invoice ${invObj.number ?? ''}`.trim(),
            text,
          });
          return;
        } catch (e) {
          // closing the share sheet is not an error
          if (e instanceof DOMException && e.name === 'AbortError') return;
          // anything else (the browser refused, or the PDF took too long to fetch for it to count as
          // the person's own tap): hand over the file to attach by hand instead
        }
      }
      saveFile(f.blob, f.fileName);
      toast('PDF downloaded. Attach it to your message.');
    });

  if (q.isPending) return <Skeleton lines={6} />;
  if (q.isError)
    return (
      <Alert tone="danger">
        {q.error.status === 404 ? 'That invoice was not found.' : q.error.message}
      </Alert>
    );
  const inv = q.data;
  const open = ['submitted', 'partially_paid', 'overdue'].includes(inv.status);
  const exportable = can('accounting:invoice:export') && inv.status !== 'draft';
  // An invoice drafted while approval is on: it is submitted, approved by someone else, and issued by that approval.
  const gated = inv.status === 'draft' && Boolean(inv.workflowId);
  const withAuthor = !gated || ['draft', 'changes_requested'].includes(inv.approval ?? 'draft');

  const run = (label: string, fn: () => Promise<void>) =>
    void act.run(async () => {
      await fn();
      await refresh();
      if (label) toast(label);
    });

  return (
    <>
      <PageHead
        title={inv.number ? `Invoice ${inv.number}` : 'Draft invoice'}
        sub={inv.contact.name}
        actions={
          <>
            <StatusBadge
              status={
                gated && inv.approval
                  ? inv.approval
                  : inv.status === 'submitted'
                    ? 'approved'
                    : inv.status
              }
            />
            {gated && inv.workflowId && !withAuthor && (
              <InlineApproveButton workflowId={inv.workflowId} />
            )}
            {gated && inv.workflowId && !withAuthor && (
              <Link className={buttonClass('secondary')} href={`/approvals/${inv.workflowId}`}>
                Open approval request
              </Link>
            )}
            {inv.status === 'draft' && withAuthor && can('accounting:invoice:edit') && (
              <Link
                className={buttonClass('secondary')}
                href={`/accounting/invoices/${inv.id}/edit`}
              >
                Edit
              </Link>
            )}
            {gated && withAuthor && can('accounting:invoice:create') && (
              <Button
                loading={act.pending}
                onClick={() =>
                  run(
                    'Submitted for approval',
                    async () =>
                      void (await api(`/workflow/instances/${inv.workflowId}/submit`, {
                        method: 'POST',
                        body: {},
                      })),
                  )
                }
              >
                Submit for approval
              </Button>
            )}
            {inv.status === 'draft' && !gated && can('accounting:invoice:create') && (
              <Button
                loading={act.pending}
                onClick={() =>
                  run(
                    `Invoice issued`,
                    async () =>
                      void (await api(`/accounting/invoices/${inv.id}/issue`, {
                        method: 'POST',
                        body: {},
                      })),
                  )
                }
              >
                Issue invoice
              </Button>
            )}
            {open && can('accounting:payment:create') && (
              <Button onClick={() => setPanel('pay')}>Record payment</Button>
            )}
            {inv.status !== 'draft' &&
              inv.status !== 'cancelled' &&
              can('accounting:credit_note:create') && (
                <Link
                  className={buttonClass('secondary')}
                  href={`/accounting/credit-notes/new?invoiceId=${inv.id}`}
                >
                  Credit note
                </Link>
              )}
            {inv.status !== 'draft' &&
              inv.status !== 'cancelled' &&
              can('accounting:waybill:create') && (
                <Link
                  className={buttonClass('secondary')}
                  href={`/accounting/waybills/new?invoiceId=${inv.id}`}
                >
                  Send goods
                </Link>
              )}
            {(inv.status !== 'draft' || can('accounting:invoice:export')) &&
              can('accounting:invoice:export') && (
                <Button
                  allowReadOnly
                  variant="secondary"
                  onClick={() =>
                    void act.run(async () => {
                      const f = await apiFile(`/accounting/invoices/${inv.id}/pdf`);
                      saveFile(f.blob, f.fileName);
                    })
                  }
                >
                  Download PDF
                </Button>
              )}
          </>
        }
      />
      {gated && <ApprovalBanner kind="invoice" approval={inv.approval ?? null} />}
      {inv.status === 'cancelled' && (
        <Alert tone="warning">
          This invoice was cancelled{inv.cancelReason ? `: ${inv.cancelReason}` : ''}. It stays on
          record and its number is not reused.
        </Alert>
      )}

      <Modal open={panel === 'pay'} onClose={() => setPanel('none')} title="Record a payment" wide>
        <PaymentPanel
          inv={inv}
          onClose={() => setPanel('none')}
          onDone={async () => {
            setPanel('none');
            await refresh();
            toast('Payment recorded');
          }}
        />
      </Modal>
      <Modal open={panel === 'cancel'} onClose={() => setPanel('none')} title="Cancel this invoice">
        <CancelPanel
          onCancel={() => setPanel('none')}
          onConfirm={async (reason) => {
            await api(`/accounting/invoices/${inv.id}/cancel`, {
              method: 'POST',
              body: { reason },
            });
            setPanel('none');
            await refresh();
            toast('Invoice cancelled');
          }}
        />
      </Modal>
      {panel === 'share' && shareUrl && (
        <Card title="Share link">
          <p className="muted small">
            Anyone with this link can view and print this invoice, until it expires in 30 days. You
            can withdraw it at any time. Share PDF sends the invoice itself as a document.
          </p>
          <div className="input-group">
            <input
              className="input"
              readOnly
              aria-label="Share link"
              value={shareUrl}
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button
              allowReadOnly
              variant="secondary"
              onClick={() =>
                void navigator.clipboard.writeText(shareUrl).then(() => toast('Link copied'))
              }
            >
              Copy
            </Button>
            <a
              className={buttonClass('secondary')}
              href={buildWhatsAppLink(shareUrl, inv)}
              target="_blank"
              rel="noopener noreferrer"
            >
              WhatsApp
            </a>
            {can('accounting:invoice:export') && (
              <Button
                allowReadOnly
                variant="secondary"
                onClick={() => void sharePdf(inv, shareUrl)}
              >
                Share PDF
              </Button>
            )}
          </div>
        </Card>
      )}

      <div className="cols-3-1">
        <Card>
          <dl className="kv">
            <>
              <dt>Customer</dt>
              <dd>
                <Link className="link" href={`/accounting/customers/${inv.contact.id}`}>
                  {inv.contact.name}
                </Link>
              </dd>
            </>
            {inv.location && (
              <>
                <dt>Location</dt>
                <dd>
                  {inv.location.label}
                  {inv.location.address ? `, ${inv.location.address}` : ''}
                </dd>
              </>
            )}
            {inv.salesPerson && (
              <>
                <dt>Sales person</dt>
                <dd>{inv.salesPerson.name}</dd>
              </>
            )}
            {inv.branch && (
              <>
                <dt>Branch</dt>
                <dd>{inv.branch.name}</dd>
              </>
            )}
            {inv.project && (
              <>
                <dt>Project</dt>
                <dd>
                  <Link className="link" href={`/projects/${inv.project.id}`}>
                    {inv.project.code} {inv.project.name}
                  </Link>
                </dd>
              </>
            )}
            <>
              <dt>Invoice date</dt>
              <dd>{showDate(inv.issueDate)}</dd>
            </>
            <>
              <dt>Due date</dt>
              <dd>{showDate(inv.dueDate)}</dd>
            </>
            {inv.receivableAccount && (
              <>
                <dt>Owed through</dt>
                <dd>
                  {inv.receivableAccount.code} {inv.receivableAccount.name}, against{' '}
                  {inv.contact.name}
                </dd>
              </>
            )}
          </dl>
          <div
            className="table-wrap stack lines"
            tabIndex={0}
            role="region"
            aria-label="Invoice items"
          >
            <table className="table">
              <caption className="visually-hidden">Invoice items</caption>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Description</th>
                  <th className="num-col">Qty</th>
                  <th className="num-col">Price</th>
                  <th className="num-col">Disc.</th>
                  <th className="num-col">VAT</th>
                  <th className="num-col">Amount</th>
                </tr>
              </thead>
              <tbody>
                {inv.lines.map((l) => (
                  <tr key={l.lineNo}>
                    <td>{l.lineNo}</td>
                    <td>{l.description}</td>
                    <td className="num-col">{qty(l.quantityMilli)}</td>
                    <td className="num-col">
                      <Money kobo={l.unitPrice} />
                    </td>
                    <td className="num-col">
                      {l.discountBp ? `${bpToPercent(l.discountBp)}%` : '—'}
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
          {inv.notes && (
            <p className="muted" style={{ whiteSpace: 'pre-wrap' }}>
              {inv.notes}
            </p>
          )}
        </Card>
        <div>
          <Card className="totals">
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
              {inv.status !== 'draft' && inv.status !== 'cancelled' && (
                <>
                  <div>
                    <dt>Paid or credited</dt>
                    <dd className="money">{formatNaira(inv.settled)}</dd>
                  </div>
                  <div className="grand">
                    <dt>Balance due</dt>
                    <dd className="money" data-testid="balance-due">
                      {formatNaira(inv.outstanding)}
                    </dd>
                  </div>
                </>
              )}
            </dl>
          </Card>
          <Attachments type="invoice" id={inv.id} canAdd={can('accounting:invoice:edit')} />
          <ApprovalTrail workflowId={inv.workflowId ?? null} />
          {inv.payments.length > 0 && (
            <Card title="Payments and credits">
              <ul className="list">
                {inv.payments.map((p) => (
                  <li key={`${p.type}-${p.id}-${p.at}`}>
                    <span>
                      <Link
                        className="link"
                        href={`/accounting/${p.type === 'receipt' ? 'receipts' : 'credit-notes'}/${p.id}`}
                      >
                        {p.type === 'receipt' ? 'Payment' : 'Credit note'}
                      </Link>{' '}
                      · {showDate(p.at)}
                    </span>
                    <Money kobo={p.amount} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {(exportable || (open && can('accounting:invoice:approve'))) && (
            <Card title="More">
              <div style={{ display: 'grid', gap: 8 }}>
                {exportable && (
                  <Button
                    variant="secondary"
                    loading={act.pending}
                    onClick={() =>
                      void act.run(async () => {
                        const s = await api<{ url: string }>(
                          `/accounting/invoices/${inv.id}/share`,
                          { method: 'POST', body: {} },
                        );
                        setShareUrl(s.url);
                        setPanel('share');
                      })
                    }
                  >
                    Create share link
                  </Button>
                )}
                {exportable && inv.status !== 'cancelled' && (
                  <Button
                    variant="secondary"
                    loading={act.pending}
                    onClick={() =>
                      run(
                        inv.status === 'overdue' ? 'Reminder sent' : 'Invoice sent',
                        async () =>
                          void (await api(`/accounting/invoices/${inv.id}/send`, {
                            method: 'POST',
                            body: inv.status === 'overdue' ? { reminder: true } : {},
                          })),
                      )
                    }
                  >
                    {inv.status === 'overdue' ? 'Send reminder' : 'E-mail to customer'}
                  </Button>
                )}
                {exportable && inv.status !== 'cancelled' && (
                  <Button
                    variant="secondary"
                    loading={act.pending}
                    onClick={() =>
                      void act.run(async () => {
                        const s = await api<{ url: string }>(
                          `/accounting/invoices/${inv.id}/share`,
                          { method: 'POST', body: {} },
                        );
                        setShareUrl(s.url);
                        window.open(buildWhatsAppLink(s.url, inv), '_blank', 'noopener,noreferrer');
                        toast('Opening WhatsApp with invoice link');
                      })
                    }
                  >
                    Send via WhatsApp
                  </Button>
                )}
                {open && can('accounting:invoice:approve') && (
                  <Button variant="ghost" onClick={() => setPanel('cancel')}>
                    Cancel invoice
                  </Button>
                )}
              </div>
            </Card>
          )}
          {inv.status === 'draft' && can('accounting:invoice:delete') && (
            <DeleteDraft
              noun="invoice"
              onDelete={async () => {
                await api(`/accounting/invoices/${inv.id}`, { method: 'DELETE' });
                await refresh();
                toast('Draft deleted');
                router.push('/accounting/invoices');
              }}
            />
          )}
        </div>
      </div>
    </>
  );
}

function PaymentPanel({
  inv,
  onDone,
  onClose,
}: {
  inv: Invoice;
  onDone: () => Promise<void>;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState(formatNaira(inv.outstanding, { symbol: false }));
  const [method, setMethod] = useState('bank_transfer');
  // the business's own payment method; `method` is the kind it posts as
  const [methodId, setMethodId] = useState<string>('');
  const pickMethod = useCallback((m: PickedMethod) => {
    setMethodId(m.id);
    setMethod(m.kind);
  }, []);
  const [date, setDate] = useState(lagosToday());
  const [reference, setReference] = useState('');
  const [bankId, setBankId] = useState('');
  const key = useRef(newIdempotencyKey()); // pressing twice records one payment
  const s = useSubmit();
  const kobo = parseNairaToKobo(amount);
  const tooMuch = kobo !== null && kobo > BigInt(inv.outstanding);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (kobo === null || kobo <= 0n || tooMuch) return;
    void s.run(async () => {
      await api('/accounting/receipts', {
        method: 'POST',
        idempotencyKey: key.current,
        body: {
          contactId: inv.contact.id,
          receivedDate: date,
          method,
          ...(methodId ? { paymentMethodId: methodId } : {}),
          amount: kobo.toString(),
          ...(reference.trim() ? { reference: reference.trim() } : {}),
          ...(method !== 'cash' && bankId ? { bankAccountId: bankId } : {}),
          allocations: [{ invoiceId: inv.id, amount: kobo.toString() }],
        },
      });
      await onDone();
    });
  };
  return (
    <>
      <form onSubmit={submit} noValidate>
        <div className="form-grid">
          <TextField
            label="Amount (₦)"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
            error={
              kobo === null
                ? 'Enter an amount, for example 1,500.00.'
                : tooMuch
                  ? `More than the ${formatNaira(inv.outstanding)} owing on this invoice.`
                  : undefined
            }
          />
          <PaymentMethodSelect value={methodId} kind={method} onChange={pickMethod} />
          <BankSelect
            label="Paid into"
            method={method}
            value={bankId}
            onChange={setBankId}
            onMethod={setMethod}
          />
          <TextField
            label="Date received"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
          />
          <TextField
            label="Reference"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            hint="Optional: transfer reference or cheque number."
          />
        </div>
        <div className="modal-actions">
          <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={s.pending}>
            Record payment
          </Button>
        </div>
      </form>
    </>
  );
}

function CancelPanel({
  onConfirm,
  onCancel,
}: {
  onConfirm: (reason: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState('');
  const s = useSubmit();
  return (
    <>
      <p className="muted small">
        The invoice is reversed in the books and stays on record. This cannot be done once a payment
        has been recorded; issue a credit note instead.
      </p>
      <TextField
        label="Reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        required
      />
      <div className="modal-actions">
        <Button allowReadOnly variant="ghost" onClick={onCancel}>
          Keep it
        </Button>
        <Button
          variant="danger"
          loading={s.pending}
          disabled={reason.trim().length < 3}
          onClick={() => void s.run(() => onConfirm(reason.trim()))}
        >
          Cancel invoice
        </Button>
      </div>
    </>
  );
}
