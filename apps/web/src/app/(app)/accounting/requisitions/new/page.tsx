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
import { MAX_ATTACHMENT_BYTES, toBase64 } from '@/components/attachments';
import { api, newIdempotencyKey } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Contact, Requisition } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

export default function NewRequisitionPage() {
  const { can, state } = useSession();
  const me = state.status === 'ready' ? state.me.id : '';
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
  // The person signed in is chosen to begin with. They can pick a colleague instead.
  const [picked, setPicked] = useState<string | null>(null);
  const employee = picked ?? me;
  const setEmployee = (id: string) => setPicked(id);
  const [files, setFiles] = useState<File[]>([]);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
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
          ...(employee && employee !== me ? { requestedForId: employee } : {}),
          ...(payee ? { payeeContactId: payee } : {}),
          ...(neededBy ? { neededBy } : {}),
        },
      });
      // The requisition exists now; its documents go on to it one by one. A failure here must not lose the requisition.
      const failed: string[] = [];
      for (const f of files) {
        try {
          await api(`/attachments/requisition/${r.id}`, {
            method: 'POST',
            body: { name: f.name, dataBase64: await toBase64(f) },
          });
        } catch {
          failed.push(f.name);
        }
      }
      await qc.invalidateQueries();
      toast(
        failed.length
          ? `Requisition saved as a draft, but these could not be attached: ${failed.join(', ')}. Add them on the next page.`
          : 'Requisition saved as a draft',
        failed.length ? 'danger' : undefined,
      );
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
            {can('org:user:approve') ? (
              <SelectField
                label="Employee"
                value={employee}
                onChange={(e) => setEmployee(e.target.value)}
                hint="Who the money is for. It is you unless you choose a colleague."
              >
                {employees.data?.employees.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                    {u.id === me ? ' (you)' : ''}
                  </option>
                ))}
              </SelectField>
            ) : (
              <TextField
                label="Employee"
                value={employees.data?.employees.find((u) => u.id === me)?.name ?? ''}
                readOnly
                hint="Requisitions are raised in your own name."
              />
            )}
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
          <div className="field import-pick">
            <label htmlFor="req-files">Supporting documents</label>
            <input
              id="req-files"
              ref={fileInput}
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx,.csv"
              onChange={(e) => {
                const chosen = Array.from(e.target.files ?? []);
                const big = chosen.find((f) => f.size > MAX_ATTACHMENT_BYTES);
                setFileProblem(
                  big
                    ? `${big.name} is too large. Keep each file under 5 MB.`
                    : files.length + chosen.length > 10
                      ? 'Up to 10 documents at a time.'
                      : null,
                );
                if (!big && files.length + chosen.length <= 10) setFiles([...files, ...chosen]);
                if (fileInput.current) fileInput.current.value = '';
              }}
            />
            <p className="muted small">
              Optional: a quote, invoice or anything that backs the request. PDF, images, Word,
              Excel or CSV, up to 5 MB each.
            </p>
            {fileProblem && <Alert tone="warning">{fileProblem}</Alert>}
            {files.length > 0 && (
              <ul className="list" aria-label="Documents to attach">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`}>
                    <span>{f.name}</span>
                    <Button
                      small
                      variant="ghost"
                      type="button"
                      aria-label={`Remove ${f.name}`}
                      onClick={() => setFiles(files.filter((_, k) => k !== i))}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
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
