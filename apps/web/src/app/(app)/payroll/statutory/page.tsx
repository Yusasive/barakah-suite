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
  TextAreaField,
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

// Nigeria Tax Act 2025 bands, in force from 1 January 2026
const DEFAULT_BANDS: BandDraft[] = [
  { widthNaira: '800000', ratePct: '0' },
  { widthNaira: '2200000', ratePct: '15' },
  { widthNaira: '9000000', ratePct: '18' },
  { widthNaira: '13000000', ratePct: '21' },
  { widthNaira: '25000000', ratePct: '23' },
  { widthNaira: '', ratePct: '25' },
];

export default function PayrollStatutoryPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(lagosToday());
  // the Consolidated Relief Allowance and the minimum tax do not apply from 2026
  const [craFixed, setCraFixed] = useState('0');
  const [craMinPct, setCraMinPct] = useState('0');
  const [craGrossPct, setCraGrossPct] = useState('0');
  const [minTaxPct, setMinTaxPct] = useState('0');
  const [rentPct, setRentPct] = useState('20');
  const [rentCap, setRentCap] = useState('500000');
  const [exemptMonthly, setExemptMonthly] = useState('70000');
  const [source, setSource] = useState('');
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

  const setActive = (t: StatutoryTable, active: boolean) =>
    void s.run(async () => {
      await api(`/payroll/statutory-tables/${t.id}/active`, { method: 'POST', body: { active } });
      toast(`${t.name} switched ${active ? 'on' : 'off'}`);
      await qc.invalidateQueries();
    });

  const updateBand = (idx: number, patch: Partial<BandDraft>) =>
    setBands((prev) => prev.map((b, i) => (i === idx ? { ...b, ...patch } : b)));

  const saveTable = (e: React.FormEvent) => {
    e.preventDefault();
    const craKobo = parseNairaToKobo(craFixed) ?? 0n;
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
          source: source.trim() || null,
          rentReliefBps: Math.round(Number(rentPct || 0) * 100),
          rentReliefCapKobo: (parseNairaToKobo(rentCap || '0') ?? 0n).toString(),
          exemptMonthlyKobo: (parseNairaToKobo(exemptMonthly || '0') ?? 0n).toString(),
        },
      });
      toast('New statutory table published');
      setOpen(false);
      setName('');
      setNotes('');
      setSource('');
      await qc.invalidateQueries();
    });
  };

  return (
    <>
      <PageHead
        title="Statutory tables"
        sub="Nigerian PAYE bands and reliefs, pension (PRA 2014) and National Housing Fund (NHF) rates, by the date they take effect. Payroll uses the latest table that is switched on for the month being paid."
        actions={
          can('payroll:setup:create') && (
            <Button onClick={() => setOpen(true)}>
              <Icon name="plus" size="sm" /> New statutory table
            </Button>
          )
        }
      />

      {q.isPending ? (
        <Skeleton lines={6} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : (
        <>
          {q.data.tables.every((t) => !t.isActive) && (
            <Alert tone="warning">
              Every statutory table is switched off, so payroll deducts no PAYE, pension or NHF.
              Switch a table on if your staff should have them deducted.
            </Alert>
          )}
          {q.data.tables.map((t) => (
            <Card key={t.id} style={t.isActive ? undefined : { opacity: 0.75 }}>
              <div className="card-head">
                <div>
                  <h2>{t.name}</h2>
                  <p className="muted">
                    Effective from {showDate(t.effectiveFrom)}
                    {t.notes ? ` · ${t.notes}` : ''}
                  </p>
                </div>
                <div className="actions">
                  <button
                    type="button"
                    className="switch"
                    role="switch"
                    aria-checked={t.isActive}
                    aria-label={`Use ${t.name} in payroll`}
                    disabled={!can('payroll:setup:edit') || s.pending}
                    onClick={() => setActive(t, !t.isActive)}
                  >
                    <span className="switch-track" aria-hidden="true" />
                    <span className="small">{t.isActive ? 'On' : 'Off'}</span>
                  </button>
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
                        {t.craFixedKobo === '0' &&
                        t.craMinPctBps === 0 &&
                        t.craGrossPctBps === 0 ? (
                          'None (abolished)'
                        ) : (
                          <>
                            max(
                            <Money kobo={t.craFixedKobo} />, {(t.craMinPctBps / 100).toFixed(1)}
                            %) + {(t.craGrossPctBps / 100).toFixed(1)}% of gross
                          </>
                        )}
                      </td>
                    </tr>
                    {t.rentReliefBps > 0 && (
                      <tr>
                        <td>Rent relief</td>
                        <td className="num-col">
                          {(t.rentReliefBps / 100).toFixed(0)}% of declared annual rent, up to{' '}
                          <Money kobo={t.rentReliefCapKobo} />
                        </td>
                      </tr>
                    )}
                    {t.exemptMonthlyKobo !== '0' && (
                      <tr>
                        <td>No PAYE at or below (minimum wage)</td>
                        <td className="num-col">
                          <Money kobo={t.exemptMonthlyKobo} /> a month
                        </td>
                      </tr>
                    )}
                    <tr>
                      <td>Minimum tax floor</td>
                      <td className="num-col">
                        {t.minTaxBps === 0
                          ? 'None'
                          : `${(t.minTaxBps / 100).toFixed(2)}% of annual gross`}
                      </td>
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
              <details className="stack">
                <summary className="small">Where these figures come from</summary>
                <p className="small muted" style={{ marginBlockStart: 8 }}>
                  {t.source ??
                    'No source recorded for this table. Add the law and sections it follows when you create a table, so it can be checked.'}
                </p>
                <p className="small muted">
                  Barakah Suite sets these defaults from the published laws and leaves them marked
                  “to be confirmed” until your tax adviser checks them. Mark a table verified once
                  they have.
                </p>
              </details>
            </Card>
          ))}
        </>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="New statutory table" wide>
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
            <TextField
              label="Rent relief (% of annual rent)"
              inputMode="decimal"
              value={rentPct}
              onChange={(e) => setRentPct(e.target.value)}
              hint="0 if the table has no rent relief."
            />
            <TextField
              label="Rent relief cap (₦ a year)"
              inputMode="decimal"
              value={rentCap}
              onChange={(e) => setRentCap(e.target.value)}
            />
            <TextField
              label="No PAYE at or below (₦ a month)"
              inputMode="decimal"
              value={exemptMonthly}
              onChange={(e) => setExemptMonthly(e.target.value)}
              hint="The national minimum wage exemption. 0 for none."
            />
            <div className="full">
              <TextField
                label="Notes (optional)"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
            <div className="full">
              <TextAreaField
                label="Source"
                rows={3}
                value={source}
                onChange={(e) => setSource(e.target.value)}
                placeholder="The law and sections these figures follow, e.g. Nigeria Tax Act 2025, s.58 and Fourth Schedule"
                hint="Shown with the table so anyone can check where the figures came from."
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
