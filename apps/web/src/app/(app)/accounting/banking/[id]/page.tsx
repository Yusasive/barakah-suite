'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  Stat,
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

function EditAccount({ b, open, onClose }: { b: BankAccount; open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title={`Edit ${b.name}`}>
      {open && <EditAccountForm b={b} onClose={onClose} />}
    </Modal>
  );
}

function EditAccountForm({ b, onClose }: { b: BankAccount; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({
    name: b.name,
    bankName: b.bankName ?? '',
    accountNumber: '',
  });
  const s = useSubmit();
  const numberBad = f.accountNumber !== '' && !/^[0-9]{6,20}$/.test(f.accountNumber);
  return (
    <>
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (numberBad) return;
          void s.run(async () => {
            await api(`/accounting/bank-accounts/${b.id}`, {
              method: 'PATCH',
              body: {
                name: f.name.trim(),
                bankName: f.bankName.trim() || null,
                ...(f.accountNumber ? { accountNumber: f.accountNumber } : {}),
              },
            });
            await qc.invalidateQueries();
            onClose();
            toast('Account saved');
          });
        }}
      >
        <div className="form-grid">
          <TextField
            label="Name"
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            required
          />
          <TextField
            label="Bank"
            value={f.bankName}
            onChange={(e) => setF({ ...f, bankName: e.target.value })}
          />
          <TextField
            label="New account number"
            inputMode="numeric"
            value={f.accountNumber}
            onChange={(e) => setF({ ...f, accountNumber: e.target.value })}
            hint={
              b.accountNumber
                ? `Now ending ${b.accountNumber.slice(-4)}. Leave blank to keep it.`
                : 'Digits only.'
            }
            error={numberBad ? '6 to 20 digits, numbers only.' : undefined}
          />
        </div>
        <div className="modal-actions">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={s.pending} disabled={f.name.trim().length < 2}>
            Save changes
          </Button>
        </div>
      </form>
    </>
  );
}

export default function BankAccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useSession();
  const [section, setSection] = useState<'statement' | 'reconcile'>('statement');
  const [editing, setEditing] = useState(false);
  const toast = useToast();
  const qc = useQueryClient();
  const toggle = useSubmit();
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
          <>
            {can('accounting:account:edit') && (
              <>
                <Button variant="secondary" onClick={() => setEditing(true)}>
                  Edit
                </Button>
                {!b.isDefault && (
                  <Button
                    variant="ghost"
                    loading={toggle.pending}
                    onClick={() =>
                      void toggle.run(async () => {
                        await api(`/accounting/bank-accounts/${b.id}`, {
                          method: 'PATCH',
                          body: { isActive: !b.isActive },
                        });
                        await qc.invalidateQueries();
                        toast(b.isActive ? 'Account deactivated' : 'Account is active again');
                      })
                    }
                  >
                    {b.isActive ? 'Deactivate' : 'Reactivate'}
                  </Button>
                )}
              </>
            )}
            <Link className="btn btn-ghost" href="/accounting/banking">
              All accounts
            </Link>
          </>
        }
      />
      <EditAccount b={b} open={editing} onClose={() => setEditing(false)} />
      {toggle.message && <Alert tone="danger">{toggle.message}</Alert>}
      {!b.isActive && (
        <Alert tone="warning">
          This account is deactivated. It stays in your books and history.
        </Alert>
      )}
      <div className="stats">
        <Stat
          label="Balance in your books"
          icon="landmark"
          value={
            <span data-testid="book-balance">
              <Money kobo={b.ledgerBalance} />
            </span>
          }
          hint="What the ledger says is in this account"
        />
        <Stat
          label="Statement lines to match"
          icon="file-text"
          chip={b.unmatchedStatementLines > 0 ? 'gold' : undefined}
          value={b.unmatchedStatementLines}
          hint={b.unmatchedStatementLines === 0 ? 'All matched' : 'Waiting for a match'}
        />
        <Stat
          label="Book entries the bank has not shown"
          icon="clock"
          chip={b.unclearedLedgerLines > 0 ? 'blue' : undefined}
          value={b.unclearedLedgerLines}
          hint="Usually cheques or transfers still on their way"
        />
        <Stat
          label="Reconciled up to"
          icon="circle-check"
          value={b.lastReconciledTo ? showDate(b.lastReconciledTo) : 'Not yet'}
          hint={
            b.lastReconciledTo
              ? 'Your last finished reconciliation'
              : 'Finish one on the Reconcile tab'
          }
        />
      </div>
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
  const [dragging, setDragging] = useState(false);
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
        <Card>
          <div className="card-head">
            <div>
              <h2>Bring in your bank statement</h2>
              <p className="muted small">
                Lines already imported are skipped, so importing the same period twice is safe.
              </p>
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
              <Icon name="sparkles" size="sm" /> Match automatically
            </Button>
          </div>
          <label
            className={`dropzone${dragging ? ' dragging' : ''}`}
            htmlFor="stmt-file"
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              onFile(e.dataTransfer.files?.[0]);
            }}
          >
            <span className="dropzone-icon" aria-hidden="true">
              <Icon name="plus" />
            </span>
            <span className="dropzone-text">
              <strong>Statement file (CSV)</strong>
              <span className="muted small">
                Download it from your bank, then drag it here or click to choose it.
              </span>
            </span>
            <input
              id="stmt-file"
              className="visually-hidden"
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => {
                onFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
        </Card>
      )}
      <div className="segmented" role="group" aria-label="Show statement lines">
        {(
          [
            ['unmatched', 'Still to match'],
            ['matched', 'Matched'],
            ['', 'All'],
          ] as const
        ).map(([v, label]) => (
          <button key={v} type="button" aria-pressed={status === v} onClick={() => setStatus(v)}>
            {label}
          </button>
        ))}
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
        <td className={`num-col ${out ? 'out' : 'in'}`}>{formatNaira(l.amount)}</td>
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
          <td colSpan={5} className="match-cell">
            <div className="match-panel">
              <div className="match-head">
                <strong>{out ? 'Money that left the bank' : 'Money that reached the bank'}</strong>
                <span className="muted small">
                  {showDate(l.date)} · {l.description} · {formatNaira(l.amount)}
                </span>
              </div>
              {s.message && <Alert tone="danger">{s.message}</Alert>}
              {open && !booking && <p className="match-title">Possible matches in your books</p>}
              {open &&
                (sugg.isPending ? (
                  <Skeleton lines={2} />
                ) : sugg.isError ? (
                  <Alert tone="danger">{sugg.error.message}</Alert>
                ) : sugg.data.suggestions.length === 0 ? (
                  <p className="muted">Nothing in your books looks like this line.</p>
                ) : (
                  <ul className="list match-list">
                    {sugg.data.suggestions.map((x) => (
                      <li key={x.id}>
                        <span className="match-what">
                          <span>
                            {showDate(x.date)} · {x.memo ?? x.type.replace(/_/g, ' ')}
                          </span>
                          <Badge tone="info">{x.reason}</Badge>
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
                <div className="match-foot">
                  <span className="muted small">
                    Nothing right? It may be missing from your books.
                  </span>
                  <Button small variant="secondary" onClick={onBook}>
                    Not in my books: record it
                  </Button>
                </div>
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
            </div>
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
          <ol className="how">
            <li>
              <span className="how-num" aria-hidden="true">
                1
              </span>
              Take the closing balance printed on your bank statement.
            </li>
            <li>
              <span className="how-num" aria-hidden="true">
                2
              </span>
              Enter it here with the statement date.
            </li>
            <li>
              <span className="how-num" aria-hidden="true">
                3
              </span>
              See what still differs from your books, and clear it.
            </li>
          </ol>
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
          <div className="modal-actions">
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
          </div>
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
        <>
          <h2 className="section-title">Earlier reconciliations</h2>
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
                      <Badge tone={r.status === 'finished' ? 'success' : 'warning'}>
                        {r.status === 'finished' ? 'Finished' : 'In progress'}
                      </Badge>
                    </td>
                    <td className="num-col">
                      <Button small variant="secondary" onClick={() => setView(r.id)}>
                        Open
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

function Row({ label, kobo, strong }: { label: string; kobo: string; strong?: boolean }) {
  return (
    <div className={`recon-row${strong ? ' strong' : ''}`}>
      <dt>{label}</dt>
      <dd>
        <Money kobo={kobo} />
      </dd>
    </div>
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
    <Card>
      <div className="card-head">
        <h2>Reconciliation to {showDate(r.asOf)}</h2>
        <Badge tone={finished ? 'success' : 'warning'}>
          {finished ? 'Finished' : 'In progress'}
        </Badge>
      </div>
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <div className="recon-cols">
        <section className="recon-side" aria-label="Bank side">
          <h3>The bank says</h3>
          <dl>
            <Row label="Statement balance" kobo={r.statementBalance} />
            <Row
              label="Plus: in your books, not yet at the bank"
              kobo={r.outstandingLedger.total}
            />
            <Row label="Adjusted bank balance" kobo={r.adjustedBankBalance} strong />
          </dl>
        </section>
        <section className="recon-side" aria-label="Books side">
          <h3>Your books say</h3>
          <dl>
            <Row label="Balance in your books" kobo={r.ledgerBalance} />
            <Row
              label="Plus: on the statement, not yet in your books"
              kobo={r.unbookedStatement.total}
            />
            <Row label="Adjusted book balance" kobo={r.adjustedBookBalance} strong />
          </dl>
        </section>
      </div>
      <div className={`recon-diff${r.balanced ? ' ok' : ''}`}>
        <span>Difference</span>
        <strong data-testid="difference">{formatNaira(r.difference)}</strong>
      </div>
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
                  <Badge tone="info">On the statement only</Badge> {showDate(l.date)} ·{' '}
                  {l.description}
                </span>
                <Money kobo={l.amount} />
              </li>
            ))}
            {r.outstandingLedger.lines.map((l) => (
              <li key={l.id}>
                <span>
                  <Badge tone="warning">In your books only</Badge> {showDate(l.date)} ·{' '}
                  {l.memo ?? l.type.replace(/_/g, ' ')}
                </span>
                <Money kobo={l.amount} />
              </li>
            ))}
          </ul>
        )}
      <div className="modal-actions">
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
        {finished && can('accounting:bank_reconciliation:approve') && (
          <Button
            variant="secondary"
            loading={s.pending}
            onClick={() => act('reopen', 'Reconciliation reopened')}
          >
            Reopen
          </Button>
        )}
        {!finished && can('accounting:bank_reconciliation:approve') && (
          <Button
            loading={s.pending}
            disabled={!r.balanced}
            onClick={() => act('finish', 'Reconciliation finished')}
          >
            Finish
          </Button>
        )}
      </div>
    </Card>
  );
}
