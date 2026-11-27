'use client';
import { Alert, Badge, Button, Modal, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import { useSubmit } from '@/lib/use-submit';
import { CsvTemplate, TEMPLATES } from '@/components/csv-template';

interface Result {
  rows: Array<{
    line: number;
    code: string;
    name: string;
    status: 'ok' | 'invalid' | 'duplicate';
    reason?: string;
  }>;
  summary: { ok: number; invalid: number; duplicate: number };
}

/** Adds accounts from a spreadsheet saved as CSV. Nothing is saved until the person has seen what would happen. */
export function ChartImport({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [csv, setCsv] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const check = useSubmit();
  const save = useSubmit();
  const close = () => {
    setCsv('');
    setResult(null);
    check.clear();
    onClose();
  };
  const choose = async (f: File | undefined) => {
    setResult(null);
    if (!f) return;
    const text = await f.text();
    setCsv(text);
    void check.run(async () =>
      setResult(
        await api<Result>('/accounting/chart/import', {
          method: 'POST',
          body: { csv: text, commit: false },
        }),
      ),
    );
  };
  return (
    <Modal
      open={open}
      onClose={close}
      wide
      title="Import accounts"
      sub="Add many accounts at once. Nothing is saved until you confirm."
    >
      {Boolean(check.error) && <Alert tone="danger">{messageFor(check.error)}</Alert>}
      {Boolean(save.error) && <Alert tone="danger">{messageFor(save.error)}</Alert>}
      <CsvTemplate {...TEMPLATES.chart} />
      <p className="muted small">Codes already in your chart are skipped.</p>
      <input
        type="file"
        accept=".csv,text/csv"
        aria-label="CSV file of accounts"
        onChange={(e) => void choose(e.target.files?.[0])}
      />
      {result && (
        <>
          <p role="status">
            <b>{result.summary.ok}</b> will be added
            {result.summary.duplicate + result.summary.invalid > 0 && (
              <>
                , <b>{result.summary.duplicate + result.summary.invalid}</b> skipped
              </>
            )}
            .
          </p>
          {result.rows.some((r) => r.status !== 'ok') && (
            <div
              className="table-wrap"
              tabIndex={0}
              role="region"
              aria-label="Rows that will be skipped"
            >
              <table className="table compact">
                <caption className="visually-hidden">Rows that will be skipped</caption>
                <thead>
                  <tr>
                    <th>Line</th>
                    <th>Account</th>
                    <th>Why</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows
                    .filter((r) => r.status !== 'ok')
                    .slice(0, 50)
                    .map((r) => (
                      <tr key={r.line}>
                        <td>{r.line}</td>
                        <td>
                          {r.code} {r.name}
                        </td>
                        <td>
                          <Badge tone={r.status === 'duplicate' ? 'warning' : 'danger'}>
                            {r.status === 'duplicate' ? 'Already there' : 'Cannot read'}
                          </Badge>{' '}
                          {r.reason}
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
        <Button allowReadOnly type="button" variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button
          type="button"
          loading={save.pending}
          disabled={!result || result.summary.ok === 0 || check.pending}
          onClick={() =>
            void save.run(async () => {
              const done = await api<Result>('/accounting/chart/import', {
                method: 'POST',
                body: { csv, commit: true },
              });
              await qc.invalidateQueries();
              toast(`${done.summary.ok} account${done.summary.ok === 1 ? '' : 's'} added`);
              close();
            })
          }
        >
          {result && result.summary.ok > 0 ? `Add ${result.summary.ok}` : 'Add them'}
        </Button>
      </div>
    </Modal>
  );
}
