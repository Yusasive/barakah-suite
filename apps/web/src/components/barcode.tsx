'use client';
import { Button, Icon, TextField, formatNaira } from '@barakah/ui';
import { type KeyboardEvent, useEffect, useState } from 'react';
import { canEncode128, code128Bars } from '@/lib/code128';
import type { Item } from '@/lib/types';

/** A Code 128 barcode as SVG: crisp at any size and on any printer. */
export function Barcode({ value, height = 48 }: { value: string; height?: number }) {
  if (!canEncode128(value)) return null;
  const { bars, width } = code128Bars(value);
  return (
    <svg
      className="barcode"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`Barcode ${value}`}
    >
      <rect width={width} height={height} fill="#fff" />
      {bars.map((b) => (
        <rect key={b.x} x={b.x} width={b.w} height={height} fill="#000" />
      ))}
    </svg>
  );
}

/** Finds the item a scanned code belongs to: its SKU (what the barcode carries), or its exact name. */
export function findScanned(items: Item[], code: string): Item | undefined {
  const c = code.trim().toLowerCase();
  if (!c) return undefined;
  return (
    items.find((it) => it.sku?.trim().toLowerCase() === c) ??
    items.find((it) => it.name.trim().toLowerCase() === c)
  );
}

/**
 * The box a barcode scanner types into. A scanner acts as a keyboard: it types the code and presses Enter, and the item is
 * added to the sale (or one more of it, if it is already there). Typing a SKU by hand and pressing Enter works the same.
 */
export function ScanBox({ items, onItem }: { items: Item[]; onItem: (item: Item) => void }) {
  const [code, setCode] = useState('');
  const [miss, setMiss] = useState<string | null>(null);
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); // never submit the form from here
    const hit = findScanned(items, code);
    if (hit) {
      onItem(hit);
      setMiss(null);
    } else if (code.trim()) setMiss(code.trim());
    setCode('');
  };
  return (
    <div className="scan-box">
      <TextField
        label="Scan a barcode"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={onKey}
        placeholder="Scan, or type a SKU and press Enter"
        autoComplete="off"
        error={miss ? `No item has the code “${miss}”.` : undefined}
        hint="Adds the item to the lines below. Scanning it again adds one more."
      />
    </div>
  );
}

/**
 * Printable shelf or product labels for an item: name, price and its SKU as a barcode, as many as wanted. Printing shows
 * the labels alone.
 */
export function BarcodeLabels({ item, onClose }: { item: Item; onClose: () => void }) {
  const [copies, setCopies] = useState('12');
  const n = Math.max(1, Math.min(200, Number.parseInt(copies, 10) || 1));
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
  if (!item.sku || !canEncode128(item.sku))
    return (
      <p className="muted">
        Give this item a SKU (letters, numbers and dashes) to print its barcode. The SKU is what the
        barcode carries, and what a scanner types back.
      </p>
    );
  return (
    <>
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
          <Button allowReadOnly type="button" onClick={print}>
            <Icon name="file-text" size="sm" /> Print labels
          </Button>
        </div>
      </div>
      <div className="barcode-sheet">
        {Array.from({ length: n }, (_, i) => (
          <div key={i} className="barcode-label">
            <span className="barcode-name">{item.name}</span>
            <Barcode value={item.sku!} />
            <span className="barcode-foot">
              <span className="mono">{item.sku}</span>
              <strong>{formatNaira(item.unitPrice)}</strong>
            </span>
          </div>
        ))}
      </div>
    </>
  );
}
