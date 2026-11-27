'use client';
import { Alert, Badge, Button, Card, Icon, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { ConfirmDialog } from './confirm';
import { api, apiFile, saveFile } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX = MAX_ATTACHMENT_BYTES;
interface Att {
  id: string;
  fileName: string;
  size: number;
  uploadedAt: string;
  uploadedBy: string | null;
  scanStatus?: 'pending' | 'clean' | 'infected' | 'failed';
  scanResult?: string | null;
}
export const toBase64 = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('The file could not be read'));
    r.readAsDataURL(f);
  });
const sizeText = (n: number) =>
  n < 1024 * 1024
    ? `${Math.max(1, Math.round(n / 1024))} KB`
    : `${(n / 1024 / 1024).toFixed(1)} MB`;

/**
 * Supporting documents on a record (a receipt photo on an expense, a signed quote on a requisition). Works for any record the
 * API lists as attachable; pass the record type and id, and whether this person may add and remove.
 */
export function Attachments({
  type,
  id,
  canAdd,
  title = 'Documents',
}: {
  type: string;
  id: string;
  canAdd: boolean;
  title?: string;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Att | null>(null);
  const s = useSubmit();
  const list = useApi<{ attachments: Att[] }>(`/attachments/${type}/${id}`);

  const choose = async (f: File | undefined) => {
    setProblem(null);
    if (!f) return;
    if (f.size > MAX) return setProblem('That file is too large. Keep it under 10 MB.');
    await s.run(async () => {
      await api(`/attachments/${type}/${id}`, {
        method: 'POST',
        body: { name: f.name, dataBase64: await toBase64(f) },
      });
      await qc.invalidateQueries();
      toast('Document added');
    });
    if (input.current) input.current.value = '';
  };

  return (
    <Card title={title}>
      {problem && <Alert tone="warning">{problem}</Alert>}
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      {list.isPending ? null : list.isError ? (
        <Alert tone="danger">{list.error.message}</Alert>
      ) : list.data.attachments.length === 0 ? (
        <p className="muted small">
          No documents yet. PDF, images, Word, Excel or CSV, up to 10 MB.
        </p>
      ) : (
        <ul className="list" aria-label={title}>
          {list.data.attachments.map((a) => (
            <li key={a.id}>
              <span>
                <Icon name="paperclip" size="sm" /> {a.fileName}{' '}
                {a.scanStatus === 'pending' && <Badge tone="warning">Scanning…</Badge>}
                {a.scanStatus === 'infected' && <Badge tone="danger">Quarantined</Badge>}
                {a.scanStatus === 'failed' && <Badge tone="warning">Scan failed</Badge>}{' '}
                <span className="muted small">
                  {sizeText(a.size)}
                  {a.uploadedBy ? ` · ${a.uploadedBy}` : ''}
                </span>
              </span>
              <span className="row-actions">
                {(!a.scanStatus || a.scanStatus === 'clean') && (
                  <Button
                    allowReadOnly
                    small
                    variant="secondary"
                    aria-label={`Download ${a.fileName}`}
                    onClick={() =>
                      void s.run(async () => {
                        const f = await apiFile(`/attachments/${type}/${id}/${a.id}`);
                        saveFile(f.blob, a.fileName);
                      })
                    }
                  >
                    <Icon name="download" size="sm" />
                  </Button>
                )}
                {canAdd && (
                  <Button
                    small
                    variant="ghost"
                    aria-label={`Remove ${a.fileName}`}
                    onClick={() => setRemoving(a)}
                  >
                    <Icon name="trash-2" size="sm" />
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canAdd && (
        <>
          <input
            ref={input}
            type="file"
            className="visually-hidden"
            id={`attach-${type}-${id}`}
            aria-label={`Choose a document for ${title.toLowerCase()}`}
            tabIndex={-1}
            accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.csv"
            onChange={(e) => void choose(e.target.files?.[0])}
          />
          <Button
            variant="secondary"
            small
            loading={s.pending}
            onClick={() => input.current?.click()}
          >
            <Icon name="plus" size="sm" /> Add a document
          </Button>
        </>
      )}
      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${removing?.fileName ?? 'document'}?`}
        confirmLabel="Remove document"
        pending={s.pending}
        onClose={() => setRemoving(null)}
        onConfirm={() =>
          void s.run(async () => {
            await api(`/attachments/${type}/${id}/${removing!.id}`, { method: 'DELETE' });
            setRemoving(null);
            await qc.invalidateQueries();
            toast('Document removed');
          })
        }
      >
        The file is deleted from this record. The removal is kept in the audit log.
      </ConfirmDialog>
    </Card>
  );
}
