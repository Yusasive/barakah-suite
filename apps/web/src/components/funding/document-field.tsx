'use client';

import { Button, Icon, useToast } from '@barakah/ui';
import type { FundingDocumentRef } from '@barakah/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { MAX_ATTACHMENT_BYTES, toBase64 } from '@/components/attachments';
import { api, apiFile, saveFile } from '@/lib/api';

const TYPE_NAMES: Record<string, string> = {
  '.pdf': 'PDF',
  '.docx': 'Word',
  '.xlsx': 'Excel',
  '.png': 'PNG',
  '.jpg': 'JPG',
  '.jpeg': 'JPEG',
  '.webp': 'WebP',
};

/**
 * A funding question answered with a document. The file is stored with the application's other
 * supporting documents; the answer keeps which one it is.
 */
export function DocumentField({
  label,
  accept,
  applicationId,
  value,
  onChange,
  readOnly,
  required = true,
}: {
  label: string;
  /** e.g. ".pdf,.docx" */
  accept: string;
  applicationId: string;
  value: FundingDocumentRef | undefined;
  onChange: (ref: FundingDocumentRef | undefined) => void;
  readOnly?: boolean;
  /** false when the question can be skipped, e.g. when another answer will do instead */
  required?: boolean;
}) {
  const id = useId();
  const toast = useToast();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const base = `/attachments/funding_application/${applicationId}`;
  const kinds = accept
    .split(',')
    .map((x) => TYPE_NAMES[x.trim()] ?? x.trim())
    .filter((x, i, all) => all.indexOf(x) === i)
    .join(', ');

  const choose = async (f: File | undefined) => {
    if (input.current) input.current.value = '';
    setProblem(null);
    if (!f) return;
    const ext = `.${f.name.split('.').pop()?.toLowerCase() ?? ''}`;
    if (!accept.split(',').includes(ext)) return setProblem(`Upload a ${kinds} file.`);
    if (f.size > MAX_ATTACHMENT_BYTES) return setProblem('Keep the file under 10 MB.');
    setBusy(true);
    try {
      const made = await api<{ id: string; fileName: string }>(base, {
        method: 'POST',
        body: { name: f.name, dataBase64: await toBase64(f) },
      });
      const previous = value;
      onChange({ attachmentId: made.id, fileName: made.fileName });
      // a replaced file is no longer wanted
      if (previous)
        await api(`${base}/${previous.attachmentId}`, { method: 'DELETE' }).catch(() => {});
      await qc.invalidateQueries();
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    if (!value) return;
    try {
      const f = await apiFile(`${base}/${value.attachmentId}`);
      saveFile(f.blob, value.fileName);
    } catch (e) {
      toast((e as Error).message, 'danger');
    }
  };

  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {!readOnly && required && <span aria-hidden="true"> *</span>}
      </label>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          flexWrap: 'wrap',
          padding: '10px 12px',
          border: '1px dashed var(--line)',
          borderRadius: 8,
        }}
      >
        {value ? (
          <button
            type="button"
            onClick={() => void download()}
            className="link"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Icon name="paperclip" size="sm" /> {value.fileName}
          </button>
        ) : (
          <span className="muted small">{readOnly ? 'Not uploaded' : `${kinds}, up to 10 MB`}</span>
        )}
        {!readOnly && (
          <>
            <input
              ref={input}
              id={id}
              type="file"
              accept={accept}
              className="visually-hidden"
              tabIndex={-1}
              onChange={(e) => void choose(e.target.files?.[0])}
            />
            <Button
              type="button"
              small
              variant="secondary"
              loading={busy}
              onClick={() => input.current?.click()}
              style={{ marginLeft: 'auto' }}
            >
              <Icon name="upload" size="sm" /> {value ? 'Replace' : 'Upload'}
            </Button>
          </>
        )}
      </div>
      {problem && (
        <small className="field-error" role="alert" style={{ color: 'var(--danger-text)' }}>
          {problem}
        </small>
      )}
    </div>
  );
}
