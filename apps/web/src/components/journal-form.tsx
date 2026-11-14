'use client';
import {
  Alert,
  Button,
  Card,
  formatNaira,
  Icon,
  parseNairaToKobo,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { lagosToday } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Account } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

interface Line {
  key: string;
  accountId: string;
  debit: string;
  credit: string;
}
const blank = (): Line => ({ key: crypto.randomUUID(), accountId: '', debit: '', credit: '' });

export interface JournalDraft {
  id: string;
  date: string;
  memo: string;
  lines: Array<{ accountId: string; debit: string; credit: string }>;
}

/** Writing or changing a manual journal draft. Nothing reaches the books until it is approved and posted. */
export function JournalForm({ draft }: { draft?: JournalDraft }) {
  const { can } = useSession();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const accounts = useApi<{ accounts: Array<Account & { subtype?: string | null }> }>(
    '/accounting/accounts',
    { active: 'true' },
    { enabled: can('accounting:account:read') },
  );
  const [date, setDate] = useState(draft?.date ?? lagosToday());
  const [memo, setMemo] = useState(draft?.memo ?? '');
  const [lines, setLines] = useState<Line[]>(
    draft
      ? draft.lines.map((l) => ({
          key: crypto.randomUUID(),
          accountId: l.accountId,
          debit: BigInt(l.debit) > 0n ? formatNaira(l.debit, { symbol: false }) : '',
          credit: BigInt(l.credit) > 0n ? formatNaira(l.credit, { symbol: false }) : '',
        }))
      : [blank(), blank()],
  );
  const [tried, setTried] = useState(false);
  const s = useSubmit();
  if (!can('accounting:journal:create'))
    return <Alert tone="warning">You do not have permission to post journals.</Alert>;

  const patch = (k: string, p: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...p } : l)));
  const amount = (t: string) => (t.trim() ? parseNairaToKobo(t) : 0n);
  const parsed = lines.map((l) => ({ l, d: amount(l.debit), c: amount(l.credit) }));
  const lineOk = (x: (typeof parsed)[number]) =>
    x.l.accountId !== '' && x.d !== null && x.c !== null && x.d > 0n !== x.c > 0n; // exactly one side, above zero
  const debits = parsed.reduce((t, x) => t + (x.d ?? 0n), 0n);
  const credits = parsed.reduce((t, x) => t + (x.c ?? 0n), 0n);
  const balanced = debits === credits && debits > 0n;
  const ok = memo.trim().length >= 3 && parsed.every(lineOk) && balanced;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!ok) return;
    void s.run(async () => {
      const r = await api<{ id: string }>(
        draft ? `/accounting/journals/${draft.id}` : '/accounting/journals',
        {
          method: draft ? 'PATCH' : 'POST',
          body: {
            date,
            memo: memo.trim(),
            lines: parsed.map((x) => ({
              accountId: x.l.accountId,
              ...(x.d! > 0n ? { debit: x.d!.toString() } : { credit: x.c!.toString() }),
            })),
          },
        },
      );
      await qc.invalidateQueries();
      toast(draft ? 'Journal saved' : 'Journal saved as a draft');
      router.push(`/accounting/journals/${r.id}`);
    });
  };

  return (
    <>
      <Card>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <form onSubmit={submit} noValidate>
          <div className="form-grid">
            <TextField
              label="Date"
              type="date"
              value={date}
              max={lagosToday()}
              onChange={(e) => setDate(e.target.value)}
              required
            />
            <TextField
              label="Description"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              required
              maxLength={300}
              error={
                tried && memo.trim().length < 3 ? 'Say what this adjustment is for.' : undefined
              }
            />
          </div>
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Journal lines">
            <table className="table doc-lines">
              <caption className="visually-hidden">Journal lines</caption>
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Debit (₦)</th>
                  <th>Credit (₦)</th>
                  <th>
                    <span className="visually-hidden">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {parsed.map((x, i) => (
                  <tr key={x.l.key}>
                    <td style={{ minInlineSize: 240 }}>
                      <select
                        className="select"
                        aria-label={`Account, line ${i + 1}`}
                        value={x.l.accountId}
                        onChange={(e) => patch(x.l.key, { accountId: e.target.value })}
                        aria-invalid={(tried && !x.l.accountId) || undefined}
                      >
                        <option value="">Choose…</option>
                        {accounts.data?.accounts
                          .filter((a) => a.subtype !== 'header')
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.code} {a.name}
                            </option>
                          ))}
                      </select>
                      {tried && !lineOk(x) && (
                        <small role="alert" style={{ color: 'var(--danger-text)' }}>
                          Choose an account and fill in either debit or credit.
                        </small>
                      )}
                    </td>
                    {(['debit', 'credit'] as const).map((k) => (
                      <td key={k}>
                        <input
                          className="input"
                          inputMode="decimal"
                          aria-label={`${k === 'debit' ? 'Debit' : 'Credit'}, line ${i + 1}`}
                          value={x.l[k]}
                          onChange={(e) => patch(x.l.key, { [k]: e.target.value })}
                          style={{ inlineSize: 140 }}
                        />
                      </td>
                    ))}
                    <td>
                      <Button
                        type="button"
                        variant="ghost"
                        small
                        aria-label={`Remove line ${i + 1}`}
                        disabled={lines.length <= 2}
                        onClick={() => setLines((ls) => ls.filter((y) => y.key !== x.l.key))}
                      >
                        <Icon name="trash-2" size="sm" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th>Total</th>
                  <th className="num-col">{formatNaira(debits)}</th>
                  <th className="num-col">{formatNaira(credits)}</th>
                  <th />
                </tr>
              </tfoot>
            </table>
          </div>
          <Button
            type="button"
            variant="secondary"
            small
            onClick={() => setLines((ls) => [...ls, blank()])}
          >
            <Icon name="plus" size="sm" /> Add a line
          </Button>
          {tried && !balanced && (
            <Alert tone="warning">
              Debits and credits must be equal. They differ by{' '}
              {formatNaira(debits > credits ? debits - credits : credits - debits)}.
            </Alert>
          )}
          <div className="form-actions submit-first">
            <Button type="submit" loading={s.pending}>
              {draft ? 'Save changes' : 'Save draft'}
            </Button>
            <Link
              className="btn btn-ghost"
              href={draft ? `/accounting/journals/${draft.id}` : '/accounting/journal-entries'}
            >
              Cancel
            </Link>
          </div>
        </form>
      </Card>
    </>
  );
}
