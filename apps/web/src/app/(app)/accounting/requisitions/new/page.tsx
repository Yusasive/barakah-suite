'use client';
import {
  Alert,
  Button,
  Card,
  PageHead,
  parseNairaToKobo,
  SelectField,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useRef, useState } from 'react';
import { api, newIdempotencyKey } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Contact, Requisition } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

export default function NewRequisitionPage() {
  const { can } = useSession();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const payees = useApi<{ contacts: Contact[] }>(
    '/accounting/contacts',
    { kind: 'supplier', active: 'true', limit: 200 },
    { enabled: can('accounting:contact:read') },
  );
  const employees = useApi<{ employees: Array<{ id: string; name: string }> }>(
    '/accounting/requisition-employees',
    undefined,
    { enabled: can('accounting:requisition:create') },
  );
  const [employee, setEmployee] = useState('');
  const [title, setTitle] = useState('');
  const [purpose, setPurpose] = useState('');
  const [amount, setAmount] = useState('');
  const [payee, setPayee] = useState('');
  const [neededBy, setNeededBy] = useState('');
  const [tried, setTried] = useState(false);
  const key = useRef(newIdempotencyKey());
  const s = useSubmit();
  if (!can('accounting:requisition:create'))
    return (
      <Alert tone="warning">
        You do not have permission to raise requisitions. Ask the owner or an administrator.
      </Alert>
    );
  const kobo = parseNairaToKobo(amount);
  const bad = { title: title.trim().length < 3, amount: kobo === null || kobo <= 0n };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (bad.title || bad.amount) return;
    void s.run(async () => {
      const r = await api<Requisition>('/accounting/requisitions', {
        method: 'POST',
        idempotencyKey: key.current,
        body: {
          title: title.trim(),
          amount: kobo!.toString(),
          ...(purpose.trim() ? { purpose: purpose.trim() } : {}),
          ...(employee ? { requestedForId: employee } : {}),
          ...(payee ? { payeeContactId: payee } : {}),
          ...(neededBy ? { neededBy } : {}),
        },
      });
      await qc.invalidateQueries();
      toast('Requisition saved as a draft');
      router.push(`/accounting/requisitions/${r.id}`);
    });
  };
  return (
    <>
      <PageHead
        title="New requisition"
        sub="Say what the money is for. You then send it for approval."
      />
      <Card>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <form onSubmit={submit} noValidate>
          <div className="form-grid">
            <SelectField
              label="Employee"
              value={employee}
              onChange={(e) => setEmployee(e.target.value)}
              hint="Who the money is for. Leave as yourself if it is for you."
            >
              <option value="">Myself</option>
              {employees.data?.employees.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </SelectField>
            <TextField
              label="What is it for?"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              maxLength={200}
              error={
                tried && bad.title ? 'Give it a short title of at least 3 letters.' : undefined
              }
            />
            <TextField
              label="Amount (₦)"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
              error={tried && bad.amount ? 'Enter an amount, for example 85,000.00.' : undefined}
            />
            <SelectField
              label="Pay to"
              value={payee}
              onChange={(e) => setPayee(e.target.value)}
              hint="Optional: a supplier, if the money goes to one."
            >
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
            hint="Optional: why it is needed."
          />
          <div className="form-actions submit-first">
            <Button type="submit" loading={s.pending}>
              Save requisition
            </Button>
            <Link className="btn btn-ghost" href="/accounting/requisitions">
              Cancel
            </Link>
          </div>
        </form>
      </Card>
    </>
  );
}
