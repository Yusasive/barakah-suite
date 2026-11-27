'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  Icon,
  Modal,
  Money,
  PageHead,
  parseNairaToKobo,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api';
import { lagosToday, showDate } from '@/lib/invoice-form';
import type { StatutoryTable } from '@/lib/payroll-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

interface BandDraft {
  widthNaira: string; // blank = open-ended top band
  ratePct: string;
}

const DEFAULT_BANDS: BandDraft[] = [
  { widthNaira: '300000', ratePct: '7' },
  { widthNaira: '300000', ratePct: '11' },
  { widthNaira: '500000', ratePct: '15' },
  { widthNaira: '500000', ratePct: '19' },
  { widthNaira: '1600000', ratePct: '21' },
  { widthNaira: '', ratePct: '24' },
];

export default function PayrollStatutoryPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(lagosToday());
  const [craFixed, setCraFixed] = useState('200000');
  const [craMinPct, setCraMinPct] = useState('1');
  const [craGrossPct, setCraGrossPct] = useState('20');
  const [minTaxPct, setMinTaxPct] = useState('1');
  const [penEmpPct, setPenEmpPct] = useState('8');
  const [penEmprPct, setPenEmprPct] = useState('10');
  const [nhfPct, setNhfPct] = useState('2.5');
  const [nhfEnabled, setNhfEnabled] = useState(true);
  const [notes, setNotes] = useState('');
  const [bands, setBands] = useState<BandDraft[]>(DEFAULT_BANDS);

  const q = useApi<{ tables: StatutoryTable[] }>('/payroll/statutory-tables');

  const verify = (id: string) =>
    void s.run(async () => {
      await api(`/payroll/statutory-tables/${id}/verify`, { method: 'POST', body: {} });
      toast('Statutory table marked as verified');
      await qc.invalidateQueries();
    });

  const updateBand = (idx: number, patch: Partial<BandDraft>) =>
    setBands((prev) => prev.map((b, i) => (i === idx ? { ...b, ...patch } : b)));

  const saveTable = (e: React.FormEvent) => {
    e.preventDefault();
    const craKobo = parseNairaToKobo(craFixed) ?? 20_000_000n;
    const payeBands = bands.map((b) => ({
      widthAnnualKobo: b.widthNaira.trim()
        ? (parseNairaToKobo(b.widthNaira) ?? 0n).toString()
        : null,
      rateBps: Math.round(Number(b.ratePct) * 100),
    }));
    void s.run(async () => {
      await api('/payroll/statutory-tables', {
        method: 'POST',
        body: {
          name: name.trim(),
          effectiveFrom,
          isVerified: true,
          payeBands,
          craFixedKobo: craKobo.toString(),
          craMinPctBps: Math.round(Number(craMinPct) * 100),
          craGrossPctBps: Math.round(Number(craGrossPct) * 100),
          minTaxBps: Math.round(Number(minTaxPct) * 100),
          pensionEmployeeBps: Math.round(Number(penEmpPct) * 100),
          pensionEmployerBps: Math.round(Number(penEmprPct) * 100),
          nhfEmployeeBps: Math.round(Number(nhfPct) * 100),
          nhfEnabled,
          notes: notes.trim() || null,
        },
      });
      toast('New statutory table published');
      setOpen(false);
      setName('');
      setNotes('');
      await qc.invalidateQueries();
    });
  };

  return (
    <>
      <PageHead
        title="Statutory tables"
        sub="Versioned Nigerian PAYE bands, Consolidated Relief Allowance (CRA), Pension (PRA 2014), and National Housing Fund (NHF) rates."
        actions={
          can('payroll:setup:create') && (
            <Button onClick={() => setOpen(true)}>
              <Icon name="plus" size="sm" /> New statutory table
            </Button>
          )
        }
      />

      {s.message && <Alert tone="danger">{s.message}</Alert>}

      {q.isPending ? (
        <Skeleton lines={6} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : (
        q.data.tables.map((t) => (
          <Card key={t.id}>
            <div className="card-head">
              <div>
                <h2>{t.name}</h2>
                <p className="muted">
                  Effective from {showDate(t.effectiveFrom)}
                  {t.notes ? ` · ${t.notes}` : ''}
                </p>
              </div>
              <div className="actions">
                {t.isVerified ? (
                  <Badge tone="success">
                    Verified{t.verifiedByName ? ` by ${t.verifiedByName}` : ''}
                  </Badge>
                ) : (
                  <>
                    <Badge tone="warning">To be confirmed by your tax adviser</Badge>
                    {can('payroll:setup:edit') && (
                      <Button small loading={s.pending} onClick={() => verify(t.id)}>
                        Mark verified
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Statutory rule</th>
                    <th className="num-col">Rate / Value</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Consolidated Relief Allowance (CRA)</td>
                    <td className="num-col">
                      max(
                      <Money kobo={t.craFixedKobo} />, {(t.craMinPctBps / 100).toFixed(1)}%) +{' '}
                      {(t.craGrossPctBps / 100).toFixed(1)}% of gross
                    </td>
                  </tr>
                  <tr>
                    <td>Minimum tax floor</td>
                    <td className="num-col">{(t.minTaxBps / 100).toFixed(2)}% of annual gross</td>
                  </tr>
                  <tr>
                    <td>Employee pension (PRA 2014)</td>
                    <td className="num-col">
                      {(t.pensionEmployeeBps / 100).toFixed(2)}% of pensionable pay
                    </td>
                  </tr>
                  <tr>
                    <td>Employer pension (PRA 2014)</td>
                    <td className="num-col">
                      {(t.pensionEmployerBps / 100).toFixed(2)}% of pensionable pay
                    </td>
                  </tr>
                  <tr>
                    <td>National Housing Fund (NHF)</td>
                    <td className="num-col">
                      {t.nhfEnabled
                        ? `${(t.nhfEmployeeBps / 100).toFixed(2)}% of basic`
                        : 'Disabled'}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="table-wrap stack">
              <h3>Annual PAYE tax bands</h3>
              <table className="table">
                <thead>
                  <tr>
                    <th>Band</th>
                    <th className="num-col">Annual width</th>
                    <th className="num-col">Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {t.payeBands.map((b, idx) => (
                    <tr key={idx}>
                      <td>Band {idx + 1}</td>
                      <td className="num-col">
                        {b.widthAnnualKobo === null ? (
                          'Remainder above'
                        ) : (
                          <Money kobo={b.widthAnnualKobo} />
                        )}
                      </td>
                      <td className="num-col">{(b.rateBps / 100).toFixed(2)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        ))
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="New statutory table"
        wide
        error={s.message}
      >
        <form onSubmit={saveTable}>
          <div className="form-grid">
            <TextField
              label="Table name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Nigeria Tax Act 2026"
              required
            />
            <TextField
              label="Effective from"
              type="date"
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
              required
            />
            <TextField
              label="CRA fixed (NGN/yr)"
              value={craFixed}
              onChange={(e) => setCraFixed(e.target.value)}
              required
            />
            <TextField
              label="CRA min % of gross"
              type="number"
              step="0.1"
              value={craMinPct}
              onChange={(e) => setCraMinPct(e.target.value)}
            />
            <TextField
              label="CRA % of gross"
              type="number"
              step="0.1"
              value={craGrossPct}
              onChange={(e) => setCraGrossPct(e.target.value)}
            />
            <TextField
              label="Minimum tax (%)"
              type="number"
              step="0.1"
              value={minTaxPct}
              onChange={(e) => setMinTaxPct(e.target.value)}
            />
            <TextField
              label="Employee pension (%)"
              type="number"
              step="0.1"
              value={penEmpPct}
              onChange={(e) => setPenEmpPct(e.target.value)}
            />
            <TextField
              label="Employer pension (%)"
              type="number"
              step="0.1"
              value={penEmprPct}
              onChange={(e) => setPenEmprPct(e.target.value)}
            />
            <TextField
              label="NHF employee (%)"
              type="number"
              step="0.1"
              value={nhfPct}
              onChange={(e) => setNhfPct(e.target.value)}
            />
            <label className="check">
              <input
                type="checkbox"
                checked={nhfEnabled}
                onChange={(e) => setNhfEnabled(e.target.checked)}
              />{' '}
              Deduct NHF
            </label>
            <div className="full">
              <TextField
                label="Notes (optional)"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>

          <div className="stack" style={{ marginTop: 12 }}>
            <h3>Annual PAYE bands (leave width blank on final band for open-ended remainder)</h3>
            {bands.map((b, idx) => (
              <div key={idx} className="form-grid">
                <TextField
                  label={`Band ${idx + 1} annual width (NGN)`}
                  value={b.widthNaira}
                  onChange={(e) => updateBand(idx, { widthNaira: e.target.value })}
                  placeholder="Blank = remainder"
                />
                <TextField
                  label="Rate (%)"
                  type="number"
                  step="0.1"
                  value={b.ratePct}
                  onChange={(e) => updateBand(idx, { ratePct: e.target.value })}
                  required
                />
              </div>
            ))}
          </div>

          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Publish statutory table
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
