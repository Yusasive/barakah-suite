'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Money,
  PageHead,
  parseNairaToKobo,
  SelectField,
  Skeleton,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { use, useState } from 'react';
import { api } from '@/lib/api';
import { lagosToday, showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type {
  Account,
  BankAccount,
  Reconciliation,
  ReconciliationRow,
  StatementLine,
  Suggestion,
} from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

export default function BankAccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useSession();
  const [section, setSection] = useState<'statement' | 'reconcile'>('statement');
  const acct = useApi<BankAccount>(`/accounting/bank-accounts/${id}`);
  if (acct.isPending) return <Skeleton lines={4} />;
  if (acct.isError)
    return (
      <Alert tone="danger">
        {acct.error.status === 404 ? 'That bank account was not found.' : acct.error.message}
      </Alert>
    );
  const b = acct.data;
  return (
    <>
      <PageHead
        title={b.name}
        sub={[b.bankName, b.accountNumber].filter(Boolean).join(' · ') || 'Bank account'}
        actions={
          <Link className="btn btn-ghost" href="/accounting/banking">
            All accounts
          </Link>
        }
      />
      <Card>
        <dl className="kv">
          <>
            <dt>Balance in your books</dt>
            <dd data-testid="book-balance">
              <Money kobo={b.ledgerBalance} />
            </dd>
          </>
          <>
            <dt>Statement lines to match</dt>
            <dd>{b.unmatchedStatementLines}</dd>
          </>
          <>
            <dt>Book entries the bank has not shown</dt>
            <dd>{b.unclearedLedgerLines}</dd>
          </>
          <>
            <dt>Reconciled up to</dt>
            <dd>{b.lastReconciledTo ? showDate(b.lastReconciledTo) : 'Not yet'}</dd>
          </>
        </dl>
      </Card>
      <nav className="tabs" aria-label="Bank account sections">
        {(['statement', 'reconcile'] as const).map((s) => (
          <button
            key={s}
            type="button"
            className="tab"
            aria-current={section === s ? 'page' : undefined}
            onClick={() => setSection(s)}
          >
            {s === 'statement' ? 'Statement' : 'Reconcile'}
          </button>
        ))}
      </nav>
      {section === 'statement' ? (
        <StatementSection
          id={id}
          canWrite={can('accounting:bank_reconciliation:create')}
          canBook={can('accounting:bank_reconciliation:approve')}
        />
      ) : (
        <ReconcileSection id={id} />
      )}
    </>
  );
}

function StatementSection({
  id,
  canWrite,
  canBook,
}: {
  id: string;
  canWrite: boolean;
  canBook: boolean;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const [status, setStatus] = useState('unmatched');
  const [open, setOpen] = useState<string | null>(null);
  const [booking, setBooking] = useState<string | null>(null);
  const lines = useApi<{ lines: StatementLine[] }>(
    `/accounting/bank-accounts/${id}/statement-lines`,
    { status, limit: 200 },
  );
  const act = useSubmit();
  const refresh = () => qc.invalidateQueries();

  const onFile = (file: File | undefined) => {
    if (!file) return;
    void act.run(async () => {
      if (file.size > 800_000)
        throw new Error('That file is too large. Export a shorter period from your bank.');
      const csv = await file.text();
      const r = await api<{ added: number; skipped: number }>(
        `/accounting/bank-accounts/${id}/statements`,
        { method: 'POST', body: { csv, fileName: file.name } },
      );
      await refresh();
      toast(`${r.added} lines added${r.skipped ? `, ${r.skipped} were already there` : ''}`);
    });
  };

  return (
    <>
      {act.message && <Alert tone="danger">{act.message}</Alert>}
      {canWrite && (
        <Card title="Bring in your bank statement">
          <p className="muted small">
            Download the statement from your bank as a CSV file and choose it here. Lines already
            imported are skipped, so it is safe to import the same period twice.
          </p>
          <div className="form-grid">
            <div className="field">
              <label className="label" htmlFor="stmt-file">
                Statement file (CSV)
              </label>
              <input
                id="stmt-file"
                className="input"
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  onFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>
          </div>
          <Button
            variant="secondary"
            loading={act.pending}
            onClick={() =>
              void act.run(async () => {
                const r = await api<{ matched: number; stillUnmatched: number }>(
                  `/accounting/bank-accounts/${id}/auto-match`,
                  { method: 'POST', body: {} },
                );
                await refresh();
                toast(`${r.matched} matched, ${r.stillUnmatched} left for you`);
              })
            }
          >
            Match automatically
          </Button>
        </Card>
      )}
      <div className="toolbar">
        <SelectField label="Show" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="unmatched">Still to match</option>
          <option value="matched">Matched</option>
          <option value="">All</option>
        </SelectField>
      </div>
      {lines.isPending ? (
        <Skeleton lines={5} />
      ) : lines.isError ? (
        <Alert tone="danger">{lines.error.message}</Alert>
      ) : lines.data.lines.length === 0 ? (
        <EmptyState title={status === 'unmatched' ? 'Nothing left to match' : 'No statement lines'}>
          {status === 'unmatched'
            ? 'Every line you imported is matched to your books.'
            : 'Import a statement to see its lines here.'}
        </EmptyState>
      ) : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Statement lines">
          <table className="table">
            <caption className="visually-hidden">Statement lines</caption>
            <thead>
              <tr>
                <th>Date</th>
                <th>Description</th>
                <th className="num-col">Amount</th>
                <th>Matched to</th>
                <th>
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.data.lines.map((l) => (
                <LineRow
                  key={l.id}
                  l={l}
                  canWrite={canWrite}
                  canBook={canBook && can('accounting:account:read')}
                  open={open === l.id}
                  booking={booking === l.id}
                  onToggle={() => setOpen(open === l.id ? null : l.id)}
                  onBook={() => setBooking(booking === l.id ? null : l.id)}
                  onDone={async (msg) => {
                    setOpen(null);
                    setBooking(null);
                    await refresh();
                    toast(msg);
                  }}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function LineRow({
  l,
  canWrite,
  canBook,
  open,
  booking,
  onToggle,
  onBook,
  onDone,
}: {
  l: StatementLine;
  canWrite: boolean;
  canBook: boolean;
  open: boolean;
  booking: boolean;
  onToggle: () => void;
  onBook: () => void;
  onDone: (msg: string) => Promise<void>;
}) {
  const s = useSubmit();
  const sugg = useApi<{ suggestions: Suggestion[] }>(
    `/accounting/statement-lines/${l.id}/suggestions`,
    undefined,
    { enabled: open && !l.matched },
  );
  const accounts = useApi<{ accounts: Account[] }>(
    '/accounting/accounts',
    { active: 'true' },
    { enabled: booking },
  );
  const [accountId, setAccountId] = useState('');
  const out = BigInt(l.amount) < 0n;
  return (
    <>
      <tr>
        <td>{showDate(l.date)}</td>
        <td>
          {l.description}
          {l.reference ? <span className="muted small"> · {l.reference}</span> : null}
        </td>
        <td className="num-col" style={{ color: out ? 'var(--danger-text)' : undefined }}>
          {formatNaira(l.amount)}
        </td>
        <td>
          {l.matched ? (
            <Badge tone="success">
              {l.matched.booked ? 'Booked' : 'Matched'}
              {l.matched.entryNo ? ` · entry ${l.matched.entryNo}` : ''}
            </Badge>
          ) : (
            <span className="muted">Not yet</span>
          )}
        </td>
        <td>
          {canWrite && l.matched && !l.matched.booked && (
            <Button
              small
              variant="ghost"
              loading={s.pending}
              onClick={() =>
                void s.run(async () => {
                  await api(`/accounting/statement-lines/${l.id}/unmatch`, {
                    method: 'POST',
                    body: {},
                  });
                  await onDone('Match removed');
                })
              }
            >
              Undo match
            </Button>
          )}
          {canWrite && !l.matched && (
            <Button small variant="secondary" onClick={onToggle}>
              {open ? 'Close' : 'Find match'}
            </Button>
          )}
        </td>
      </tr>
      {(open || booking) && !l.matched && (
        <tr>
          <td colSpan={5}>
            {s.message && <Alert tone="danger">{s.message}</Alert>}
            {open &&
              (sugg.isPending ? (
                <Skeleton lines={2} />
              ) : sugg.isError ? (
                <Alert tone="danger">{sugg.error.message}</Alert>
              ) : sugg.data.suggestions.length === 0 ? (
                <p className="muted">Nothing in your books looks like this line.</p>
              ) : (
                <ul className="list">
                  {sugg.data.suggestions.map((x) => (
                    <li key={x.id}>
                      <span>
                        {showDate(x.date)} · {x.memo ?? x.type.replace(/_/g, ' ')} ·{' '}
                        <span className="muted small">{x.reason}</span>
                      </span>
                      <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                        <Money kobo={x.amount} />
                        <Button
                          small
                          loading={s.pending}
                          aria-label={`Match to ${x.memo ?? 'entry'} on ${x.date}`}
                          onClick={() =>
                            void s.run(async () => {
                              await api(`/accounting/statement-lines/${l.id}/match`, {
                                method: 'POST',
                                body: { journalLineId: x.id },
                              });
                              await onDone('Matched');
                            })
                          }
                        >
                          Match
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              ))}
            {open && canBook && !booking && (
              <Button small variant="ghost" onClick={onBook}>
                Not in my books: record it
              </Button>
            )}
            {booking && (
              <div className="form-grid">
                <SelectField
                  label={out ? 'What was this money spent on?' : 'What is this income?'}
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  hint="For example a bank charge or interest."
                >
                  <option value="">Choose an account…</option>
                  {accounts.data?.accounts
                    .filter((a) => a.type === (out ? 'expense' : 'income'))
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} {a.name}
                      </option>
                    ))}
                </SelectField>
                <div style={{ alignSelf: 'end' }}>
                  <Button
                    loading={s.pending}
                    disabled={!accountId}
                    onClick={() =>
                      void s.run(async () => {
                        await api(`/accounting/statement-lines/${l.id}/book`, {
                          method: 'POST',
                          body: { accountId },
                        });
                        await onDone('Recorded in your books');
                      })
                    }
                  >
                    Record it
                  </Button>
                </div>
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function ReconcileSection({ id }: { id: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const list = useApi<{ reconciliations: ReconciliationRow[] }>(
    `/accounting/bank-accounts/${id}/reconciliations`,
  );
  const [asOf, setAsOf] = useState(lagosToday());
  const [balance, setBalance] = useState('');
  const [view, setView] = useState<string | null>(null);
  const s = useSubmit();
  const kobo = parseNairaToKobo(balance, { allowNegative: true });
  return (
    <>
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      {can('accounting:bank_reconciliation:create') && (
        <Card title="Start a reconciliation">
          <p className="muted small">
            Enter the closing balance printed on your bank statement for the date. The screen then
            shows what still differs from your books.
          </p>
          <div className="form-grid">
            <TextField
              label="Statement date"
              type="date"
              value={asOf}
              onChange={(e) => setAsOf(e.target.value)}
              required
            />
            <TextField
              label="Closing balance on the statement (₦)"
              inputMode="decimal"
              value={balance}
              onChange={(e) => setBalance(e.target.value)}
              required
              error={
                balance && kobo === null
                  ? 'Enter an amount, for example 1,250,000.00 (use - for overdrawn).'
                  : undefined
              }
            />
          </div>
          <Button
            loading={s.pending}
            disabled={kobo === null}
            onClick={() =>
              void s.run(async () => {
                const r = await api<Reconciliation>(
                  `/accounting/bank-accounts/${id}/reconciliations`,
                  { method: 'POST', body: { asOf, statementBalance: kobo!.toString() } },
                );
                await qc.invalidateQueries();
                setView(r.id);
                toast('Reconciliation started');
              })
            }
          >
            Start
          </Button>
        </Card>
      )}
      {view && <ReconView id={view} onClose={() => setView(null)} />}
      {list.isPending ? (
        <Skeleton lines={3} />
      ) : list.isError ? (
        <Alert tone="danger">{list.error.message}</Alert>
      ) : list.data.reconciliations.length === 0 ? (
        <EmptyState title="No reconciliations yet">
          Reconcile against your bank statement to be sure the books match the bank.
        </EmptyState>
      ) : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Reconciliations">
          <table className="table">
            <caption className="visually-hidden">Reconciliations</caption>
            <thead>
              <tr>
                <th>Up to</th>
                <th className="num-col">Statement balance</th>
                <th>Status</th>
                <th>
                  <span className="visually-hidden">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.data.reconciliations.map((r) => (
                <tr key={r.id}>
                  <td>{showDate(r.asOf)}</td>
                  <td className="num-col">
                    <Money kobo={r.statementBalance} />
                  </td>
                  <td>
                    <StatusBadge status={r.status === 'finished' ? 'posted' : 'draft'} />
                  </td>
                  <td>
                    <Button small variant="ghost" onClick={() => setView(r.id)}>
                      Open
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function ReconView({ id, onClose }: { id: string; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const q = useApi<Reconciliation>(`/accounting/reconciliations/${id}`);
  const s = useSubmit();
  if (q.isPending) return <Skeleton lines={4} />;
  if (q.isError) return <Alert tone="danger">{q.error.message}</Alert>;
  const r = q.data;
  const finished = r.status === 'finished';
  const act = (path: string, msg: string) =>
    void s.run(async () => {
      await api(`/accounting/reconciliations/${id}/${path}`, { method: 'POST', body: {} });
      await qc.invalidateQueries();
      toast(msg);
    });
  return (
    <Card title={`Reconciliation to ${showDate(r.asOf)}`}>
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <dl className="kv">
        <>
          <dt>Statement balance</dt>
          <dd>
            <Money kobo={r.statementBalance} />
          </dd>
        </>
        <>
          <dt>Plus: in your books, not yet at the bank</dt>
          <dd>
            <Money kobo={r.outstandingLedger.total} />
          </dd>
        </>
        <>
          <dt>Adjusted bank balance</dt>
          <dd>
            <Money kobo={r.adjustedBankBalance} />
          </dd>
        </>
        <>
          <dt>Balance in your books</dt>
          <dd>
            <Money kobo={r.ledgerBalance} />
          </dd>
        </>
        <>
          <dt>Plus: on the statement, not yet in your books</dt>
          <dd>
            <Money kobo={r.unbookedStatement.total} />
          </dd>
        </>
        <>
          <dt>Adjusted book balance</dt>
          <dd>
            <Money kobo={r.adjustedBookBalance} />
          </dd>
        </>
        <>
          <dt>Difference</dt>
          <dd data-testid="difference">
            <strong>{formatNaira(r.difference)}</strong>
          </dd>
        </>
      </dl>
      {r.balanced ? (
        <Alert tone="success">The books and the bank agree.</Alert>
      ) : (
        <Alert tone="warning">
          They do not agree yet. Match the remaining statement lines, or record the ones your books
          are missing, then check again.
        </Alert>
      )}
      {!r.balanced &&
        (r.outstandingLedger.lines.length > 0 || r.unbookedStatement.lines.length > 0) && (
          <ul className="list">
            {r.unbookedStatement.lines.map((l) => (
              <li key={l.id}>
                <span>
                  On the statement only: {showDate(l.date)} · {l.description}
                </span>
                <Money kobo={l.amount} />
              </li>
            ))}
            {r.outstandingLedger.lines.map((l) => (
              <li key={l.id}>
                <span>
                  In your books only: {showDate(l.date)} · {l.memo ?? l.type.replace(/_/g, ' ')}
                </span>
                <Money kobo={l.amount} />
              </li>
            ))}
          </ul>
        )}
      <div style={{ display: 'flex', gap: 8 }}>
        {!finished && can('accounting:bank_reconciliation:approve') && (
          <Button
            loading={s.pending}
            disabled={!r.balanced}
            onClick={() => act('finish', 'Reconciliation finished')}
          >
            Finish
          </Button>
        )}
        {finished && can('accounting:bank_reconciliation:approve') && (
          <Button
            variant="secondary"
            loading={s.pending}
            onClick={() => act('reopen', 'Reconciliation reopened')}
          >
            Reopen
          </Button>
        )}
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
    </Card>
  );
}
