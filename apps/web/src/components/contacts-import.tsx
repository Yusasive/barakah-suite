'use client';
import { Alert, Badge, Button, Modal, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { api } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import { useSubmit } from '@/lib/use-submit';

interface Result {
  committed: boolean;
  willAdd: number;
  skipped: number;
  ignoredColumns: string[];
  rows: Array<{
    line: number;
    name: string | null;
    status: 'ok' | 'invalid' | 'duplicate';
    reason: string | null;
  }>;
}
const MAX_BYTES = 400_000;
const TEMPLATE =
  'Name,Phone,Email,Address,Contact person\nAde Stores,0803 123 4567,ade@example.ng,"12 Market Road, Ibadan",Ade Bello\n';

/** Add many people at once from a spreadsheet saved as CSV: choose the file, see what will happen, then confirm. */
export function ContactsImport({
  kind,
  open,
  onClose,
}: {
  kind: 'customer' | 'supplier';
  open: boolean;
  onClose: () => void;
}) {
  const noun = kind === 'customer' ? 'customers' : 'suppliers';
  const toast = useToast();
  const qc = useQueryClient();
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const check = useSubmit();
  const save = useSubmit();

  const reset = () => {
    setCsv('');
    setFileName('');
    setResult(null);
    setReadError(null);
    check.clear();
    save.clear();
  };
  const close = () => {
    reset();
    onClose();
  };
  const choose = async (f: File | undefined) => {
    setResult(null);
    setReadError(null);
    if (!f) return;
    if (f.size > MAX_BYTES) {
      setReadError('That file is too large. Keep it under 400 KB, about 3,000 rows, or split it.');
      return;
    }
    setFileName(f.name);
    const text = await f.text();
    setCsv(text);
    void check.run(async () => {
      setResult(
        await api<Result>('/accounting/contacts/import', {
          method: 'POST',
          body: { csv: text, kind, commit: false },
        }),
      );
    });
  };

  return (
    <Modal
      open={open}
      onClose={close}
      wide
      title={`Import ${noun}`}
      sub="Add many at once from a spreadsheet. Nothing is saved until you confirm."
    >
      {readError && <Alert tone="danger">{readError}</Alert>}
      {Boolean(check.error) && <Alert tone="danger">{messageFor(check.error)}</Alert>}
      {Boolean(save.error) && <Alert tone="danger">{messageFor(save.error)}</Alert>}
      <div className="import-pick">
        <p className="muted small">
          Save your spreadsheet as <b>CSV</b>. The first row holds the column titles; only{' '}
          <b>Name</b> is required. Phone, Email, Address, Tax ID, Contact person and Payment terms
          are used if present.{' '}
          <a
            className="link"
            download={`${noun}-template.csv`}
            href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`}
          >
            Download an example
          </a>
        </p>
        <input
          ref={file}
          type="file"
          accept=".csv,text/csv"
          aria-label={`CSV file of ${noun}`}
          onChange={(e) => void choose(e.target.files?.[0])}
        />
      </div>

      {result && (
        <>
          <p role="status">
            <b>{result.willAdd}</b> will be added
            {result.skipped > 0 && (
              <>
                , <b>{result.skipped}</b> skipped
              </>
            )}
            .{' '}
            {result.ignoredColumns.length > 0 && (
              <span className="muted small">Not used: {result.ignoredColumns.join(', ')}.</span>
            )}
          </p>
          {result.skipped > 0 && (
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
                    <th>Name</th>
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
                        <td>{r.name ?? '—'}</td>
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
        <Button type="button" variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button
          type="button"
          loading={save.pending}
          disabled={!result || result.willAdd === 0 || check.pending}
          onClick={() =>
            void save.run(async () => {
              const done = await api<Result>('/accounting/contacts/import', {
                method: 'POST',
                body: { csv, kind, commit: true },
              });
              await qc.invalidateQueries();
              toast(`${done.willAdd} ${done.willAdd === 1 ? noun.slice(0, -1) : noun} added`);
              close();
            })
          }
        >
          {result && result.willAdd > 0
            ? `Add ${result.willAdd} ${result.willAdd === 1 ? noun.slice(0, -1) : noun}`
            : 'Add them'}
        </Button>
      </div>
      <span className="visually-hidden">{fileName}</span>
    </Modal>
  );
}
