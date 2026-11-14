'use client';
import { Alert, Button, Card, Money, PageHead, Skeleton, TextField, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { sourceLabel } from '@/lib/journal-ui';

interface Entry {
  id: string;
  number: number;
  date: string;
  source: string;
  memo: string | null;
  postedBy: string | null;
  journalId: string | null;
  reversedBy: string | null;
  reversible: boolean;
  lines: Array<{
    code: string;
    account: string;
    debit: string;
    credit: string;
    memo: string | null;
    contact: string | null;
  }>;
}

export default function JournalEntryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useApi<Entry>(`/accounting/journal-entries/${id}`);
  const { can } = useSession();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();
  const [reversing, setReversing] = useState(false);
  const [reason, setReason] = useState('');
  if (q.isPending) return <Skeleton lines={5} />;
  if (q.isError)
    return (
      <Alert tone="danger">
        {q.error.status === 404 ? 'That entry was not found.' : q.error.message}
      </Alert>
    );
  const e = q.data;
  const sum = (k: 'debit' | 'credit') => e.lines.reduce((s, l) => s + BigInt(l[k]), 0n).toString();
  return (
    <>
      <PageHead
        title={`Entry ${e.number}`}
        sub={`${sourceLabel(e.source)} · ${showDate(e.date)}${e.postedBy ? ` · posted by ${e.postedBy}` : ''}`}
      />
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      {e.reversedBy && (
        <Alert tone="info">
          This entry has been reversed.{' '}
          <Link className="link" href={`/accounting/journal-entries/${e.reversedBy}`}>
            See the reversal
          </Link>
          .
        </Alert>
      )}
      {e.memo && <p>{e.memo}</p>}
      {e.journalId && (
        <p>
          <Link className="link" href={`/accounting/journals/${e.journalId}`}>
            Open the journal and its approval
          </Link>
        </p>
      )}
      {e.reversible && can('accounting:journal:create') && (
        <p>
          <Button variant="secondary" onClick={() => setReversing(true)}>
            Reverse this entry
          </Button>
        </p>
      )}
      <ConfirmDialog
        open={reversing}
        title={`Reverse entry ${e.number}?`}
        confirmLabel="Start the reversal"
        keepLabel="Not now"
        danger={false}
        pending={s.pending}
        error={s.message}
        onClose={() => setReversing(false)}
        onConfirm={() =>
          void s.run(async () => {
            const r = await api<{ id: string }>(`/accounting/journal-entries/${e.id}/reverse`, {
              method: 'POST',
              body: { reason: reason.trim() },
            });
            await qc.invalidateQueries();
            toast('Reversal drafted. It needs approval before it is posted.');
            router.push(`/accounting/journals/${r.id}`);
          })
        }
      >
        <p>
          This drafts a new journal that undoes the entry, with debits and credits swapped. Nothing
          changes in the books until someone else approves it and it is posted. The original stays
          on record.
        </p>
        <TextField
          label="Why is it being reversed?"
          value={reason}
          onChange={(ev) => setReason(ev.target.value)}
          maxLength={200}
          hint="At least 3 letters."
        />
      </ConfirmDialog>
      <Card>
        <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Entry lines">
          <table className="table">
            <caption className="visually-hidden">Entry lines</caption>
            <thead>
              <tr>
                <th>Account</th>
                <th>Note</th>
                <th className="num-col">Debit</th>
                <th className="num-col">Credit</th>
              </tr>
            </thead>
            <tbody>
              {e.lines.map((l, i) => (
                <tr key={i}>
                  <td>
                    {l.code} {l.account}
                    {l.contact ? <span className="muted small"> · {l.contact}</span> : null}
                  </td>
                  <td>{l.memo ?? ''}</td>
                  <td className="num-col">
                    {BigInt(l.debit) > 0n ? <Money kobo={l.debit} /> : ''}
                  </td>
                  <td className="num-col">
                    {BigInt(l.credit) > 0n ? <Money kobo={l.credit} /> : ''}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th colSpan={2}>Total</th>
                <th className="num-col">
                  <Money kobo={sum('debit')} />
                </th>
                <th className="num-col">
                  <Money kobo={sum('credit')} />
                </th>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>
    </>
  );
}
