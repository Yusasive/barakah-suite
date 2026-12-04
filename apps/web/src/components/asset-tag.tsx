'use client';
import { assetTagProblem } from '@barakah/contracts';
import { Button, Icon, TextField } from '@barakah/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { type KeyboardEvent, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import type { FixedAsset, TagCheck } from '@/lib/assets-types';
import { useApi } from '@/lib/queries';
import { useDebounced } from '@/lib/use-debounced';

/** The page a Barakah Suite QR label opens: it finds the asset by its tag code and shows its record. */
export const assetScanPath = (tag: string) => `/assets/scan?tag=${encodeURIComponent(tag)}`;

/**
 * The tag code in whatever a scanner typed: a Barakah Suite QR label carries the full address of the scan page, a plain
 * label or a person typing gives the code itself.
 */
export function tagFromScan(text: string): string {
  const t = text.trim();
  try {
    const u = new URL(t);
    const tag = u.searchParams.get('tag');
    if (u.pathname.endsWith('/assets/scan') && tag) return tag.trim();
  } catch {
    // not an address: the code itself
  }
  return t;
}

/**
 * The Asset Tag Code field: the code from an existing label, typed as printed, or a new one made by "Generate". Checks as you
 * type that no other asset in the company (in any branch) already holds it, and says which one does, if you may see it.
 */
export function TagCodeField({
  value,
  onChange,
  exceptId,
  categoryId,
  error,
}: {
  value: string;
  onChange: (v: string) => void;
  /** The asset being edited: its own tag is not a clash. */
  exceptId?: string;
  /** Generate uses the category's code as the prefix (IT-0001) unless the box already starts with one. */
  categoryId?: string;
  /** The API's message for this field after a save, if any. */
  error?: string;
}) {
  const typed = value.trim();
  const local = typed ? assetTagProblem(typed) : null;
  const term = useDebounced(typed, 350);
  const check = useApi<TagCheck>(
    '/assets/tags/check',
    { code: term, exceptId },
    { enabled: Boolean(term) && !assetTagProblem(term), staleTime: 5_000 },
  );
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const generate = async () => {
    setGenerating(true);
    setGenError(null);
    try {
      // "LAP" or "LAP-" in the box is taken as the prefix wanted.
      const prefix = /^[A-Za-z0-9]{1,12}-?$/.test(typed) ? typed.replace(/-$/, '') : undefined;
      const r = await api<{ tagCode: string }>('/assets/tags/suggest', {
        query: { prefix, categoryId: prefix ? undefined : categoryId || undefined },
      });
      onChange(r.tagCode);
    } catch (e) {
      setGenError(e instanceof Error ? e.message : 'Could not generate a code');
    } finally {
      setGenerating(false);
    }
  };

  const current = check.data && check.data.tagCode === typed ? check.data : null;
  const clash = current && !current.available ? current : null;
  const shownError = error ?? local ?? clash?.problem ?? genError ?? undefined;
  return (
    <div className="tag-field full">
      <div className="tag-field-row">
        <TextField
          label="Asset Tag Code (optional)"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="e.g. LAP-0042"
          maxLength={60}
          autoComplete="off"
          spellCheck={false}
          error={shownError}
          hint="The code on the item's label, exactly as printed. No label yet? Generate one, then print it."
          grow
        />
        <Button
          type="button"
          variant="secondary"
          loading={generating}
          onClick={() => void generate()}
        >
          <Icon name="refresh-cw" size="sm" /> Generate
        </Button>
      </div>
      {clash?.holder && (
        <p className="small">
          <Link href={`/assets/${clash.holder.id}`} className="link" target="_blank">
            Open {clash.holder.code} — {clash.holder.name}
          </Link>
        </p>
      )}
      {current?.available && !shownError && (
        <p className="small muted" role="status">
          <Icon name="circle-check" size="sm" /> {typed} is free to use.
        </p>
      )}
    </div>
  );
}

/** One label: the QR code (which opens the asset when scanned) and the tag code in plain text beneath it. */
function Label({ asset, qr }: { asset: Pick<FixedAsset, 'name' | 'tagCode'>; qr: string }) {
  return (
    <div className="barcode-label asset-label">
      {/* A data: image from the qrcode library; next/image adds nothing here. */}
      <img src={qr} alt={`QR code for ${asset.tagCode}`} className="asset-label-qr" />
      <span className="asset-label-code mono">{asset.tagCode}</span>
      <span className="barcode-name">{asset.name}</span>
    </div>
  );
}

/**
 * Print Label: the asset's tag code as plain text and as a QR code, as many copies as wanted. Also how a worn label is
 * replaced: the same code is printed again, so the record and every report still match the item.
 */
export function AssetLabels({
  asset,
  onClose,
}: {
  asset: Pick<FixedAsset, 'name' | 'tagCode'>;
  onClose: () => void;
}) {
  const [copies, setCopies] = useState('1');
  const [qr, setQr] = useState<string | null>(null);
  const n = Math.max(1, Math.min(100, Number.parseInt(copies, 10) || 1));
  const tag = asset.tagCode;

  useEffect(() => {
    if (!tag) return;
    let live = true;
    void QRCode.toDataURL(`${window.location.origin}${assetScanPath(tag)}`, {
      margin: 1,
      width: 240,
      errorCorrectionLevel: 'M',
    }).then((d) => live && setQr(d));
    return () => {
      live = false;
    };
  }, [tag]);
  useEffect(() => () => document.body.classList.remove('printing-labels'), []);

  const print = () => {
    document.body.classList.add('printing-labels');
    const done = () => {
      document.body.classList.remove('printing-labels');
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    setTimeout(() => window.print(), 50);
  };

  if (!tag)
    return (
      <p className="muted">
        This asset has no tag code yet. Add one under Edit details (type the code on its existing
        label, or generate one), then print its label here.
      </p>
    );
  return (
    <>
      <p className="muted small">
        Scanning the QR code opens this asset's record for anyone signed in who may see it. The code
        is printed beneath it too, for reading by eye.
      </p>
      <div className="toolbar">
        <TextField
          label="How many labels"
          inputMode="numeric"
          value={copies}
          onChange={(e) => setCopies(e.target.value)}
        />
        <div className="toolbar-end">
          <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button allowReadOnly type="button" onClick={print} disabled={!qr}>
            <Icon name="file-text" size="sm" /> Print label{n === 1 ? '' : 's'}
          </Button>
        </div>
      </div>
      {qr && (
        <div className="barcode-sheet">
          {Array.from({ length: n }, (_, i) => (
            <Label key={i} asset={asset} qr={qr} />
          ))}
        </div>
      )}
    </>
  );
}

/**
 * The box a scanner types into on the register. A handheld scanner reading a Barakah Suite QR label types its address; a
 * plain label or a person types the code. Either way, Enter opens the asset.
 */
export function TagScanBox() {
  const router = useRouter();
  const [text, setText] = useState('');
  const [miss, setMiss] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const onKey = async (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const tag = tagFromScan(text);
    if (!tag) return;
    setBusy(true);
    setMiss(null);
    try {
      const a = await api<{ id: string }>('/assets/by-tag', { query: { code: tag } });
      router.push(`/assets/${a.id}`);
    } catch (err) {
      setMiss(
        err instanceof ApiError && err.status === 403
          ? `The asset tagged “${tag}” is in a branch you do not have access to.`
          : `No asset has the tag code “${tag}”.`,
      );
      setText('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="scan-box">
      <TextField
        label="Scan an asset label"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => void onKey(e)}
        placeholder="Scan the QR label, or type a tag code and press Enter"
        autoComplete="off"
        spellCheck={false}
        readOnly={busy}
        aria-busy={busy}
        error={miss ?? undefined}
      />
    </div>
  );
}
