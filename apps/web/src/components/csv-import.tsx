'use client';
import { Alert, Badge, Button, Icon, Modal, Money, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { CsvTemplate, TEMPLATES } from '@/components/csv-template';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

interface Result {
  committed: boolean;
  summary: {
    rows: number;
    ok: number;
    invalid: number;
    duplicate: number;
    documents: number;
    created: number;
  };
  ignoredColumns: string[];
  rows: Array<{
    line: number;
    label: string;
    status: 'ok' | 'invalid' | 'duplicate';
    reason: string | null;
  }>;
  documents: Array<{
    ref: string;
    label: string;
    lines: number;
    total: string;
    status: 'ok' | 'invalid' | 'duplicate';
  }>;
  results: Array<{ ref: string; id?: string; number?: string | null; error?: string }>;
}

const KINDS = {
  items: {
    endpoint: '/accounting/imports/items',
    permission: 'accounting:item:create',
    title: 'Import items',
    noun: ['item', 'items'],
    template: TEMPLATES.priceList,
    finalise: null,
    note: 'Items already on your price list (same name) are skipped.',
  },
  invoices: {
    endpoint: '/accounting/imports/invoices',
    permission: 'accounting:invoice:create',
    title: 'Import invoices',
    noun: ['invoice', 'invoices'],
    template: TEMPLATES.invoices,
    finalise: {
      label: 'Issue them now: they go into the books and into each customer’s balance',
      permission: 'accounting:invoice:approve',
      hint: 'For moving open invoices over from another system. Left unticked, they come in as drafts you can check and issue.',
    },
    note: 'Customers must already exist (import them first). Invoices imported before are skipped.',
  },
  bills: {
    endpoint: '/accounting/imports/bills',
    permission: 'accounting:bill:create',
    title: 'Import bills',
    noun: ['bill', 'bills'],
    template: TEMPLATES.bills,
    finalise: {
      label: 'Post them now: they go into the books and into what you owe each supplier',
      permission: 'accounting:bill:approve',
      hint: 'For moving unpaid bills over from another system. Left unticked, they come in as drafts.',
    },
    note: 'Suppliers must already exist. A bill whose reference is already recorded for that supplier is skipped.',
  },
  receipts: {
    endpoint: '/accounting/imports/receipts',
    permission: 'accounting:payment:create',
    title: 'Import receipts',
    noun: ['receipt', 'receipts'],
    template: TEMPLATES.receipts,
    finalise: null,
    note: 'Receipts go straight into the books, so check the preview before confirming. Customers must already exist. A row naming an invoice is applied to it; otherwise the oldest unpaid invoices are settled first, and anything left over stays as the customer’s credit. Receipt Refs imported before are skipped.',
  },
  supplierPayments: {
    endpoint: '/accounting/imports/supplier-payments',
    permission: 'accounting:payment:create',
    title: 'Import supplier payments',
    noun: ['payment', 'payments'],
    template: TEMPLATES.supplierPayments,
    finalise: null,
    note: 'They come in as drafts and go through approval like any payment; nothing reaches the books until someone who may approve payments posts them. Suppliers must already exist. A row naming a bill is applied to it. Payment Refs imported before are skipped.',
  },
  warehouses: {
    endpoint: '/inventory/warehouses/import',
    permission: 'inventory:warehouse:create',
    title: 'Import warehouses',
    noun: ['warehouse', 'warehouses'],
    template: TEMPLATES.warehouses,
    finalise: null,
    note: 'A warehouse whose code is already in use is skipped. Branch is optional: leave it blank for a warehouse that serves every branch.',
  },
  budgets: {
    endpoint: '/budgeting/budgets/import',
    permission: '',
    title: 'Import budget lines',
    noun: ['budget line', 'budget lines'],
    template: TEMPLATES.budgets,
    finalise: null,
    note: 'The lines go into the period chosen on the page. Departments and account codes must already exist. A line the period already has (same department, account and category) is skipped.',
  },
  supplierBanks: {
    endpoint: '/accounting/suppliers-bank/import',
    permission: 'accounting:contact:create',
    title: 'Import supplier bank details',
    noun: ['bank account', 'bank accounts'],
    template: TEMPLATES.supplierBanks,
    finalise: null,
    note: 'Suppliers must already exist on your Suppliers list. Account numbers already saved for a supplier are skipped.',
  },
  journals: {
    endpoint: '/accounting/imports/journals',
    permission: 'accounting:journal:create',
    title: 'Import opening balances or journals',
    noun: ['journal', 'journals'],
    template: TEMPLATES.journals,
    finalise: null,
    note: 'Each journal must balance. They come in as drafts and go through approval before they are posted, like any manual journal.',
  },
  assets: {
    endpoint: '/assets/import',
    permission: 'assets:asset:create',
    title: 'Import fixed assets',
    noun: ['asset', 'assets'],
    template: TEMPLATES.assets,
    finalise: null,
    note: 'One row per physical item. Each Tag Code must be new to your company (in every branch) and appear once in the file; rows whose asset code is already in the register are skipped. No capitalisation journal is posted.',
  },
} as const;
export type ImportKind = keyof typeof KINDS;

const ROW_KINDS: ReadonlyArray<ImportKind> = [
  'items',
  'assets',
  'warehouses',
  'budgets',
  'supplierBanks',
];

export function ImportCsv({
  kind,
  label = 'Import CSV',
  extra,
}: {
  kind: ImportKind;
  label?: string;
  /** more fields the endpoint needs, such as the budget period the lines go into */
  extra?: Record<string, string>;
}) {
  const k = KINDS[kind];
  const { can } = useSession();
  const [open, setOpen] = useState(false);
  if (!can(k.permission)) return null;
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Icon name="plus" size="sm" /> {label}
      </Button>
      {open && <ImportDialog kind={kind} extra={extra} onClose={() => setOpen(false)} />}
    </>
  );
}

function ImportDialog({
  kind,
  extra,
  onClose,
}: {
  kind: ImportKind;
  extra?: Record<string, string>;
  onClose: () => void;
}) {
  const k = KINDS[kind];
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const [csv, setCsv] = useState('');
  const [finalise, setFinalise] = useState(false);
  const [preview, setPreview] = useState<Result | null>(null);
  const [done, setDone] = useState<Result | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const check = useSubmit();
  const save = useSubmit();
  const [one, many] = k.noun;
  const run = (text: string, fin: boolean) =>
    void check.run(async () => {
      setPreview(
        await api<Result>(k.endpoint, {
          method: 'POST',
          // only the imports that can post straight away take "finalise"; the others refuse unknown fields
          body: { ...extra, csv: text, commit: false, ...(k.finalise ? { finalise: fin } : {}) },
        }),
      );
    });
  const choose = async (f: File | undefined) => {
    setPreview(null);
    setDone(null);
    setReadError(null);
    if (!f) return;
    if (f.size > 850_000)
      return setReadError('That file is too large. Split it into files of up to 2,000 rows.');
    const text = await f.text();
    setCsv(text);
    run(text, finalise);
  };
  const commit = () =>
    void save.run(async () => {
      const r = await api<Result>(k.endpoint, {
        method: 'POST',
        body: { ...extra, csv, commit: true, ...(k.finalise ? { finalise } : {}) },
      });
      await qc.invalidateQueries();
      setDone(r);
      const failed = r.results.filter((x) => x.error).length;
      toast(
        `${r.summary.created} ${r.summary.created === 1 ? one : many} imported${failed ? `, ${failed} could not be` : ''}`,
        failed ? 'danger' : undefined,
      );
    });
  const docs = !ROW_KINDS.includes(kind);
  const readyCount = docs
    ? (preview?.documents.filter((d) => d.status === 'ok').length ?? 0)
    : (preview?.summary.ok ?? 0);
  const problems = preview?.rows.filter((r) => r.status !== 'ok') ?? [];

  return (
    <Modal open onClose={onClose} wide title={k.title} sub="Nothing is saved until you confirm.">
      {readError && <Alert tone="danger">{readError}</Alert>}
      {done ? (
        <>
          <Alert tone={done.results.some((r) => r.error) ? 'warning' : 'success'}>
            {done.summary.created} {done.summary.created === 1 ? one : many} imported.
          </Alert>
          {done.results.some((r) => r.error) && (
            <ul className="todo-list">
              {done.results
                .filter((r) => r.error)
                .map((r) => (
                  <li key={r.ref}>
                    <strong>{r.ref}</strong>: {r.error}
                  </li>
                ))}
            </ul>
          )}
          <div className="modal-actions">
            <Button allowReadOnly onClick={onClose}>
              Done
            </Button>
          </div>
        </>
      ) : (
        <>
          <CsvTemplate {...k.template} />
          <p className="muted small">{k.note}</p>
          {k.finalise && can(k.finalise.permission) && (
            <label className="check">
              <input
                type="checkbox"
                checked={finalise}
                onChange={(e) => {
                  setFinalise(e.target.checked);
                  if (csv) run(csv, e.target.checked);
                }}
              />
              <span>
                {k.finalise.label}
                <span className="muted small block">{k.finalise.hint}</span>
              </span>
            </label>
          )}
          <input
            type="file"
            accept=".csv,text/csv"
            aria-label={`CSV file of ${many}`}
            onChange={(e) => void choose(e.target.files?.[0])}
          />
          {preview && (
            <>
              <p role="status">
                <b>{readyCount}</b> {readyCount === 1 ? one : many} ready
                {docs && ` (${preview.summary.ok} rows)`}
                {preview.summary.invalid > 0 && (
                  <>
                    , <b>{preview.summary.invalid}</b> row{preview.summary.invalid === 1 ? '' : 's'}{' '}
                    with problems
                  </>
                )}
                {preview.summary.duplicate > 0 && <>, {preview.summary.duplicate} already there</>}.
                {preview.ignoredColumns.length > 0 && (
                  <span className="muted small">
                    {' '}
                    Not used: {preview.ignoredColumns.join(', ')}.
                  </span>
                )}
              </p>
              {docs && preview.documents.length > 0 && (
                <div className="table-wrap" tabIndex={0} role="region" aria-label={`${many} found`}>
                  <table className="table compact">
                    <caption className="visually-hidden">{many} found in the file</caption>
                    <thead>
                      <tr>
                        <th>Ref</th>
                        <th>
                          {kind === 'invoices' || kind === 'receipts'
                            ? 'Customer'
                            : kind === 'bills'
                              ? 'Supplier'
                              : 'Memo'}
                        </th>
                        {kind !== 'receipts' && <th className="num-col">Lines</th>}
                        <th className="num-col">
                          {kind === 'journals'
                            ? 'Debits'
                            : kind === 'receipts'
                              ? 'Amount'
                              : 'Before VAT'}
                        </th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.documents.slice(0, 100).map((d) => (
                        <tr key={d.ref}>
                          <td className="mono">{d.ref}</td>
                          <td>{d.label}</td>
                          {kind !== 'receipts' && <td className="num-col">{d.lines}</td>}
                          <td className="num-col">
                            <Money kobo={d.total} />
                          </td>
                          <td>
                            <StatusBadge status={d.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {problems.length > 0 && (
                <div
                  className="table-wrap"
                  tabIndex={0}
                  role="region"
                  aria-label="Rows that need attention"
                >
                  <table className="table compact">
                    <caption className="visually-hidden">Rows that need attention</caption>
                    <thead>
                      <tr>
                        <th>Line</th>
                        <th>Row</th>
                        <th>Why</th>
                      </tr>
                    </thead>
                    <tbody>
                      {problems.slice(0, 100).map((r) => (
                        <tr key={`${r.line}-${r.label}`}>
                          <td>{r.line}</td>
                          <td>{r.label}</td>
                          <td style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                            <StatusBadge status={r.status} /> {r.reason}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
          <div className="modal-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              loading={save.pending}
              disabled={!preview || readyCount === 0 || check.pending}
              onClick={commit}
            >
              {readyCount > 0
                ? `Import ${readyCount} ${readyCount === 1 ? one : many}${
                    k.finalise && finalise ? (kind === 'invoices' ? ' and issue' : ' and post') : ''
                  }`
                : 'Import'}
            </Button>
          </div>
        </>
      )}
    </Modal>
  );
}

function StatusBadge({ status }: { status: 'ok' | 'invalid' | 'duplicate' }) {
  return (
    <Badge tone={status === 'ok' ? 'success' : status === 'duplicate' ? 'warning' : 'danger'}>
      {status === 'ok' ? 'Ready' : status === 'duplicate' ? 'Already there' : 'Fix this'}
    </Badge>
  );
}
