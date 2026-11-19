'use client';
import { Alert, Button, Card, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { ConfirmDialog } from './confirm';
import { api, apiFile } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import { useBlobUrl } from '@/lib/use-blob-url';
import { useSubmit } from '@/lib/use-submit';

const MAX = 2 * 1024 * 1024;

const toBase64 = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('The file could not be read'));
    r.readAsDataURL(f);
  });

/** The business's logo: shown on invoices, receipts and the page customers open. PNG or JPEG, up to 2 MB. */
export function LogoCard({ hasLogo, canEdit }: { hasLogo: boolean; canEdit: boolean }) {
  const toast = useToast();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [version, setVersion] = useState(0);
  const s = useSubmit();
  const url = useBlobUrl(
    hasLogo ? async () => (await apiFile('/org/logo')).blob : null,
    `${hasLogo}-${version}`,
  );

  const choose = async (f: File | undefined) => {
    setProblem(null);
    if (!f) return;
    if (!/^image\/(png|jpeg)$/.test(f.type)) return setProblem('Use a PNG or JPEG image.');
    if (f.size > MAX) return setProblem('That image is too large. Choose one up to 2 MB.');
    await s.run(async () => {
      await api('/org/logo', {
        method: 'PUT',
        body: { name: f.name, dataBase64: await toBase64(f) },
      });
      setVersion((v) => v + 1);
      await qc.invalidateQueries();
      toast('Logo saved');
    });
    if (input.current) input.current.value = '';
  };

  return (
    <Card title="Logo">
      {problem && <Alert tone="warning">{problem}</Alert>}
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <div className="logo-row">
        <div className="logo-preview" aria-live="polite">
          {url ? (
            <img src={url} alt="Your logo" />
          ) : (
            <span className="muted small">No logo yet</span>
          )}
        </div>
        <div className="logo-actions">
          <p className="muted small">
            Shown at the top of your invoices, receipts and statements, and on the page your
            customers open. A square or wide PNG or JPEG image up to 2 MB works best.
          </p>
          {canEdit && (
            <div className="row-actions">
              <label className="btn btn-secondary">
                {hasLogo ? 'Change logo' : 'Upload logo'}
                <input
                  ref={input}
                  className="visually-hidden"
                  type="file"
                  accept="image/png,image/jpeg"
                  onChange={(e) => void choose(e.target.files?.[0])}
                />
              </label>
              {hasLogo && (
                <Button variant="ghost" onClick={() => setRemoving(true)}>
                  Remove
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={removing}
        title="Remove your logo?"
        confirmLabel="Remove logo"
        keepLabel="Keep it"
        pending={s.pending}
        error={s.message ?? undefined}
        onClose={() => setRemoving(false)}
        onConfirm={() =>
          void s.run(async () => {
            await api('/org/logo', { method: 'DELETE' });
            setRemoving(false);
            await qc.invalidateQueries();
            toast('Logo removed');
          })
        }
      >
        Invoices and receipts go back to showing only your business name. You can upload it again at
        any time.
      </ConfirmDialog>
    </Card>
  );
}
