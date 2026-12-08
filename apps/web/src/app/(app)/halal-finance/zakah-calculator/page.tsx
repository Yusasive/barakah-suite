'use client';
import {
  Alert,
  Button,
  Card,
  formatNaira,
  Icon,
  PageHead,
  parseNairaToKobo,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import Link from 'next/link';
import { useState } from 'react';
import { apiFile, saveFile } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';

interface Rates {
  nisabRates: Array<{
    standard: 'gold' | 'silver';
    weight_grams: string;
    price_per_gram_kobo: string;
    nisab_kobo: string;
    effective_date: string;
    source_note: string;
  }>;
  settings: { nisab_standard: 'gold' | 'silver'; rate_bps: number };
}

const ASSETS = [
  ['cash', 'Cash in hand and in the bank'],
  ['gold', 'Gold and silver (value today)'],
  ['stock', 'Stock held for sale (value at today’s selling price)'],
  ['receivables', 'Money owed to you that you expect to be paid'],
  ['investments', 'Shares and investments held for trading'],
  ['other', 'Other zakatable assets'],
] as const;
const LIABILITIES = [
  ['payables', 'Debts due within the year (suppliers, bills)'],
  ['wages', 'Wages, taxes and rent due now'],
] as const;

type Key = (typeof ASSETS)[number][0] | (typeof LIABILITIES)[number][0];

/**
 * A quick Zakah working: type in what you hold and owe, and see whether it reaches the nisab and what is due.
 * Nothing is saved. For a recorded assessment from the books, use the Zakah tab.
 */
export default function ZakahCalculatorPage() {
  const q = useApi<Rates>('/islamic/zakah');
  const [vals, setVals] = useState<Partial<Record<Key, string>>>({});
  const [standard, setStandard] = useState<'gold' | 'silver' | null>(null);
  const [exporting, setExporting] = useState<'pdf' | 'doc' | null>(null);
  const toast = useToast();

  if (q.isPending) return <Skeleton lines={6} />;
  if (q.isError) return <Alert tone="danger">{q.error.message}</Alert>;

  const std = standard ?? q.data.settings.nisab_standard;
  const rate = q.data.settings.rate_bps || 250; // 2.5%
  const nisab = q.data.nisabRates.find((n) => n.standard === std);
  const k = (key: Key) => {
    const t = vals[key]?.trim();
    if (!t) return 0n;
    const v = parseNairaToKobo(t);
    return v !== null && v > 0n ? v : 0n;
  };
  const bad = (key: Key) => {
    const t = vals[key]?.trim();
    return Boolean(t) && (parseNairaToKobo(t!) === null || parseNairaToKobo(t!)! < 0n);
  };
  const assets = ASSETS.reduce((s, [key]) => s + k(key), 0n);
  const owed = LIABILITIES.reduce((s, [key]) => s + k(key), 0n);
  const base = assets > owed ? assets - owed : 0n;
  const nisabKobo = nisab ? BigInt(nisab.nisab_kobo) : null;
  const reaches = nisabKobo !== null && base >= nisabKobo;
  const due = reaches ? (base * BigInt(rate) + 5000n) / 10000n : 0n;
  const anyBad = [...ASSETS, ...LIABILITIES].some(([key]) => bad(key));

  /** The same working as a document to keep, print or share. The server works it through again. */
  const exportAs = async (format: 'pdf' | 'doc') => {
    setExporting(format);
    try {
      const values = Object.fromEntries(
        [...ASSETS, ...LIABILITIES].map(([key]) => [key, k(key).toString()]),
      );
      const f = await apiFile('/islamic/zakah/calculator/export', {
        method: 'POST',
        body: { format, standard: std, values },
      });
      saveFile(f.blob, f.fileName);
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setExporting(null);
    }
  };

  const field = ([key, label]: readonly [Key, string]) => (
    <TextField
      key={key}
      label={label}
      inputMode="decimal"
      placeholder="0.00"
      value={vals[key] ?? ''}
      onChange={(e) => setVals((v) => ({ ...v, [key]: e.target.value }))}
      error={bad(key) ? 'Enter an amount, for example 250,000.' : undefined}
    />
  );

  return (
    <>
      <PageHead
        title="Zakah calculator"
        sub="Work out Zakah from what you hold and owe today, and download the working as a PDF or Word document. Nothing is saved; to record an assessment from your books, use the Zakah tab."
      />
      <div className="cols-3-1">
        <div style={{ display: 'grid', gap: 16 }}>
          <Card title="What you hold">
            <div className="form-grid">{ASSETS.map(field)}</div>
          </Card>
          <Card title="What you owe now">
            <p className="muted small">Only debts due within the coming year are taken off.</p>
            <div className="form-grid">{LIABILITIES.map(field)}</div>
          </Card>
        </div>
        <Card title="Result">
          <SelectField
            label="Nisab measured by"
            value={std}
            onChange={(e) => setStandard(e.target.value as 'gold' | 'silver')}
          >
            <option value="gold">Gold (85 g)</option>
            <option value="silver">Silver (595 g)</option>
          </SelectField>
          {nisab ? (
            <p className="muted small">
              Nisab today: <strong>{formatNaira(nisab.nisab_kobo)}</strong> ({nisab.weight_grams} g
              at {formatNaira(nisab.price_per_gram_kobo)} a gram, {showDate(nisab.effective_date)}
              ). {nisab.source_note}
            </p>
          ) : (
            <Alert tone="warning">No {std} price is set yet, so the nisab cannot be checked.</Alert>
          )}
          <dl className="kv">
            <dt>Zakatable assets</dt>
            <dd className="num">{formatNaira(assets.toString())}</dd>
            <dt>Less debts due now</dt>
            <dd className="num">−{formatNaira(owed.toString())}</dd>
            <dt>Net zakatable wealth</dt>
            <dd className="num">
              <strong>{formatNaira(base.toString())}</strong>
            </dd>
            <dt>Zakah due ({(rate / 100).toFixed(1)}%)</dt>
            <dd className="num">
              <strong data-testid="zakah-due">{formatNaira(due.toString())}</strong>
            </dd>
          </dl>
          {nisabKobo !== null && base > 0n && (
            <Alert tone={reaches ? 'success' : 'info'}>
              {reaches
                ? 'Your wealth reaches the nisab. Zakah is due once it has been held for a lunar year (hawl).'
                : `Below the nisab by ${formatNaira((nisabKobo - base).toString())}, so no Zakah is due on this.`}
            </Alert>
          )}
          <div className="actions">
            <Button
              variant="secondary"
              loading={exporting === 'pdf'}
              disabled={anyBad || exporting !== null}
              onClick={() => void exportAs('pdf')}
            >
              <Icon name="download" size="sm" /> Download PDF
            </Button>
            <Button
              variant="secondary"
              loading={exporting === 'doc'}
              disabled={anyBad || exporting !== null}
              onClick={() => void exportAs('doc')}
            >
              <Icon name="file-text" size="sm" /> Download Word
            </Button>
          </div>
          <p className="muted small">
            A guide, not a ruling: ask a scholar about anything particular to your situation.{' '}
            <Link className="link" href="/halal-finance/zakah">
              Record a Zakah assessment
            </Link>
          </p>
        </Card>
      </div>
    </>
  );
}
