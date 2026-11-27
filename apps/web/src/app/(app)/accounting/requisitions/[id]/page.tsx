'use client';
import {
  Alert,
  Button,
  buttonClass,
  Card,
  formatNaira,
  Modal,
  parseNairaToKobo,
  TextAreaField,
  Money,
  PageHead,
  SelectField,
  Skeleton,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { use, useState } from 'react';
import { Attachments } from '@/components/attachments';
import { ApprovalTrail } from '@/components/approval-trail';
import { BankSelect } from '@/components/bank-select';
import { StepTrail } from '@/components/list-kit';
import { api } from '@/lib/api';
import { lagosToday, showDate } from '@/lib/invoice-form';
import { METHOD_LABEL } from '@/lib/methods';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Account, Contact, Requisition } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

function EditRequisition({
  r,
  open,
  onClose,
}: {
  r: Requisition;
  open: boolean;
  onClose: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const payees = useApi<{ contacts: Contact[] }>(
    '/accounting/contacts',
    { kind: 'supplier', active: 'true', limit: 200 },
    { enabled: open && can('accounting:contact:read') },
  );
  const [title, setTitle] = useState(r.title);
  const [amount, setAmount] = useState(formatNaira(r.amount, { symbol: false }));
  const [payee, setPayee] = useState(r.payee?.id ?? '');
  const [neededBy, setNeededBy] = useState(r.neededBy ?? '');
  const [purpose, setPurpose] = useState(r.purpose ?? '');
  const s = useSubmit();
  const kobo = parseNairaToKobo(amount);
  const ok = title.trim().length >= 3 && kobo !== null && kobo > 0n;
  return (
    <Modal open={open} onClose={onClose} title="Edit requisition" wide error={s.message}>
      {open && (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (!ok) return;
            void s.run(async () => {
              await api(`/accounting/requisitions/${r.id}`, {
                method: 'PATCH',
                body: {
                  title: title.trim(),
                  amount: kobo!.toString(),
                  ...(purpose.trim() ? { purpose: purpose.trim() } : {}),
                  ...(payee ? { payeeContactId: payee } : {}),
                  ...(neededBy ? { neededBy } : {}),
                },
              });
              await qc.invalidateQueries();
              onClose();
              toast('Requisition saved');
            });
          }}
        >
          {s.message && <Alert tone="danger">{s.message}</Alert>}
          <div className="form-grid">
            <TextField
              label="What is it for?"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              maxLength={200}
            />
            <TextField
              label="Amount (₦)"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
              error={
                kobo === null || kobo <= 0n ? 'Enter an amount, for example 85,000.00.' : undefined
              }
            />
            <SelectField label="Pay to" value={payee} onChange={(e) => setPayee(e.target.value)}>
              <option value="">No one in particular</option>
              {payees.data?.contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
            <TextField
              label="Needed by"
              type="date"
              value={neededBy}
              onChange={(e) => setNeededBy(e.target.value)}
            />
          </div>
          <TextAreaField
            label="Details"
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            maxLength={1000}
          />
          <div className="modal-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending} disabled={!ok}>
              Save changes
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export default function RequisitionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const toast = useToast();
  const qc = useQueryClient();
  const { can, state } = useSession();
  const me = state.status === 'ready' ? state.me : null;
  const q = useApi<Requisition>(`/accounting/requisitions/${id}`);
  const accounts = useApi<{ accounts: Account[] }>(
    '/accounting/accounts',
    { type: 'expense', active: 'true' },
    { enabled: can('accounting:account:read') && can('accounting:payment:create') },
  );
  const [accountId, setAccountId] = useState('');
  const [method, setMethod] = useState('bank_transfer');
  const [bankId, setBankId] = useState('');
  const [paidDate, setPaidDate] = useState(lagosToday());
  const [editing, setEditing] = useState(false);
  const s = useSubmit();
  if (q.isPending) return <Skeleton lines={5} />;
  if (q.isError)
    return (
      <Alert tone="danger">
        {q.error.status === 404 ? 'That requisition was not found.' : q.error.message}
      </Alert>
    );
  const r = q.data;
  const canPay = r.state === 'approved' && can('accounting:payment:create');
  const canEdit =
    r.state === 'draft' && can('accounting:requisition:edit') && me?.id === r.requester.id;
  return (
    <>
      <PageHead
        title={`${r.number}: ${r.title}`}
        sub={`Requested for ${r.employee?.name ?? r.requester.name}`}
        actions={
          <>
            <StatusBadge status={r.state} />
            {canEdit && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                Edit
              </Button>
            )}
            <Link className={buttonClass('secondary')} href={`/approvals/${r.workflowId}`}>
              {r.state === 'draft' ? 'Send for approval' : 'Approval history'}
            </Link>
          </>
        }
      />
      <EditRequisition r={r} open={editing} onClose={() => setEditing(false)} />
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <section className="approval-summary" aria-label="Summary">
        <div>
          <span className="muted small">Amount</span>
          <strong className="approval-big">
            <Money kobo={r.amount} />
          </strong>
        </div>
        {r.employee && (
          <div>
            <span className="muted small">Employee</span>
            <strong>{r.employee.name}</strong>
          </div>
        )}
        <div>
          <span className="muted small">Entered by</span>
          <strong>{r.requester.name}</strong>
          <span className="muted small">{showDate(r.createdAt)}</span>
        </div>
        {r.payee && (
          <div>
            <span className="muted small">Pay to</span>
            <strong>{r.payee.name}</strong>
          </div>
        )}
        {r.neededBy && (
          <div>
            <span className="muted small">Needed by</span>
            <strong>{showDate(r.neededBy)}</strong>
          </div>
        )}
        {r.paidAt && (
          <div>
            <span className="muted small">Paid</span>
            <strong>{showDate(r.paidAt)}</strong>
          </div>
        )}
      </section>
      {['draft', 'pending_approval', 'approved', 'paid'].includes(r.state) && (
        <Card>
          <StepTrail
            label="Where this requisition stands"
            steps={['Draft', 'Waiting for approval', 'Approved', 'Paid']}
            at={['draft', 'pending_approval', 'approved', 'paid'].indexOf(r.state)}
          />
        </Card>
      )}
      <Attachments
        type="requisition"
        id={r.id}
        canAdd={can('accounting:requisition:create') && r.state !== 'paid'}
      />
      <ApprovalTrail workflowId={r.workflowId} />
      {r.purpose && (
        <Card title="Purpose">
          <p className="purpose">{r.purpose}</p>
        </Card>
      )}
      {canPay && (
        <Card title="Pay this requisition">
          <p className="muted small">
            Choose which expense it is and how the money leaves. This records it in the books.
          </p>
          <div className="form-grid">
            <SelectField
              label="Expense account"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              required
            >
              <option value="">Choose…</option>
              {accounts.data?.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} {a.name}
                </option>
              ))}
            </SelectField>
            <SelectField label="Paid by" value={method} onChange={(e) => setMethod(e.target.value)}>
              {Object.entries(METHOD_LABEL).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </SelectField>
            <BankSelect
              label="Paid from"
              method={method}
              value={bankId}
              onChange={setBankId}
              onMethod={setMethod}
            />
            <TextField
              label="Date paid"
              type="date"
              value={paidDate}
              onChange={(e) => setPaidDate(e.target.value)}
              required
            />
          </div>
          <div className="modal-actions">
            <Button
              loading={s.pending}
              disabled={!accountId}
              onClick={() =>
                void s.run(async () => {
                  await api(`/accounting/requisitions/${r.id}/pay`, {
                    method: 'POST',
                    body: {
                      accountId,
                      method,
                      paidDate,
                      ...(method !== 'cash' && bankId ? { bankAccountId: bankId } : {}),
                    },
                  });
                  await qc.invalidateQueries();
                  toast('Requisition paid');
                })
              }
            >
              Pay {r.number}
            </Button>
          </div>
        </Card>
      )}
    </>
  );
}
