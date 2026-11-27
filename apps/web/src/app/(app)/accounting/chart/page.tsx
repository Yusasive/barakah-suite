'use client';
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Money,
  PageHead,
  SelectField,
  Skeleton,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { ChartAccountForm } from '@/components/chart-account-form';
import { ChartImport } from '@/components/chart-import';
import { api, apiFile, saveFile } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { ChartAccount } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

const SECTIONS: Array<[ChartAccount['type'], string]> = [
  ['asset', 'Assets'],
  ['liability', 'Liabilities'],
  ['equity', 'Equity'],
  ['income', 'Income'],
  ['expense', 'Expenses'],
];

/** Every account the business posts to, grouped under headings, with what each holds now. */
export default function ChartPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useApi<{ accounts: ChartAccount[] }>('/accounting/chart');
  const [show, setShow] = useState<'active' | 'all'>('active');
  const [form, setForm] = useState<{ account?: ChartAccount; parentId?: string } | null>(null);
  const [importing, setImporting] = useState(false);
  const act = useSubmit();
  const edit = can('accounting:account:edit');

  const rows = useMemo(() => {
    const all = (q.data?.accounts ?? []).filter((a) => show === 'all' || a.isActive);
    const kids = new Map<string | null, ChartAccount[]>();
    const ids = new Set(all.map((a) => a.id));
    for (const a of all) {
      const key = a.parentId && ids.has(a.parentId) ? a.parentId : null;
      kids.set(key, [...(kids.get(key) ?? []), a]);
    }
    const walk = (
      parent: string | null,
      depth: number,
      type: string,
    ): Array<[ChartAccount, number]> =>
      (kids.get(parent) ?? [])
        .filter((a) => a.type === type)
        .flatMap((a) => [[a, depth] as [ChartAccount, number], ...walk(a.id, depth + 1, type)]);
    return SECTIONS.map(([type, label]) => ({ type, label, items: walk(null, 0, type) }));
  }, [q.data, show]);

  const toggle = (a: ChartAccount) =>
    void act.run(async () => {
      await api(`/accounting/accounts/${a.id}/${a.isActive ? 'deactivate' : 'reactivate'}`, {
        method: 'POST',
        body: {},
      });
      await qc.invalidateQueries();
      toast(a.isActive ? 'Account deactivated' : 'Account reactivated');
    });

  return (
    <>
      <PageHead
        title="Chart of accounts"
        sub="The accounts your transactions are recorded in. Invoices, bills, expenses and payments post to the right ones automatically."
        actions={
          <>
            {can('accounting:account:export') && (
              <Button
                allowReadOnly
                variant="secondary"
                loading={act.pending}
                onClick={() =>
                  void act.run(async () => {
                    const f = await apiFile('/accounting/chart/export');
                    saveFile(f.blob, f.fileName);
                  })
                }
              >
                Export CSV
              </Button>
            )}
            {can('accounting:account:create') && (
              <>
                <Button variant="secondary" onClick={() => setImporting(true)}>
                  Import CSV
                </Button>
                <Button onClick={() => setForm({})}>New account</Button>
              </>
            )}
          </>
        }
      />
      {Boolean(act.error) && <Alert tone="danger">{messageFor(act.error)}</Alert>}
      <div className="toolbar">
        <SelectField
          label="Show"
          value={show}
          onChange={(e) => setShow(e.target.value as 'active' | 'all')}
        >
          <option value="active">Active accounts</option>
          <option value="all">Including deactivated</option>
        </SelectField>
      </div>
      {q.isPending ? (
        <Skeleton lines={8} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : q.data.accounts.length === 0 ? (
        <EmptyState title="No accounts yet">Add your first account, or import a list.</EmptyState>
      ) : (
        rows.map((sec) => (
          <section key={sec.type} aria-label={sec.label}>
            <h2 className="step-title">{sec.label}</h2>
            <div className="table-wrap stack" tabIndex={0} role="region" aria-label={sec.label}>
              <table className="table">
                <caption className="visually-hidden">{sec.label}</caption>
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Name</th>
                    <th className="num-col">Balance</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {sec.items.map(([a, depth]) => (
                    <tr key={a.id} className={a.isActive ? undefined : 'muted'}>
                      <td>{a.code}</td>
                      <td style={{ paddingLeft: `${0.75 + depth * 1.25}rem` }}>
                        {/* one wrapping block, so a long name and its badges never push the page wider than the phone */}
                        <div
                          style={{ minInlineSize: 0, textAlign: 'start', overflowWrap: 'anywhere' }}
                        >
                          {a.isGroup ? <strong>{a.name}</strong> : a.name}{' '}
                          {!a.isActive && <Badge tone="neutral">Inactive</Badge>}{' '}
                          {a.isSystem && <Badge tone="info">System</Badge>}
                        </div>
                      </td>
                      <td className="num-col">
                        <Money kobo={a.isGroup ? a.total : a.balance} />
                      </td>
                      <td>
                        {/* separate buttons that wrap, so a row never grows wider than a small phone */}
                        <div
                          style={{
                            display: 'flex',
                            gap: 8,
                            flexWrap: 'wrap',
                            justifyContent: 'flex-end',
                          }}
                        >
                          {a.isGroup && a.isActive && can('accounting:account:create') && (
                            <Button
                              small
                              variant="ghost"
                              onClick={() => setForm({ parentId: a.id })}
                            >
                              Add under
                            </Button>
                          )}
                          {edit && (
                            <>
                              <Button small variant="ghost" onClick={() => setForm({ account: a })}>
                                Edit
                              </Button>
                              <Button
                                small
                                variant="ghost"
                                loading={act.pending}
                                onClick={() => toggle(a)}
                              >
                                {a.isActive ? 'Deactivate' : 'Reactivate'}
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {sec.items.length === 0 && (
                    <tr>
                      <td colSpan={4} className="muted">
                        Nothing here yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        ))
      )}
      {form && (
        <ChartAccountForm
          key={form.account?.id ?? form.parentId ?? 'new'}
          open
          onClose={() => setForm(null)}
          accounts={q.data?.accounts ?? []}
          account={form.account}
          parentId={form.parentId}
        />
      )}
      <ChartImport open={importing} onClose={() => setImporting(false)} />
    </>
  );
}
