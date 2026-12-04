'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Modal,
  MoneyField,
  PageHead,
  parseNairaToKobo,
  SelectField,
  Skeleton,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface TakafulProvider {
  id: string;
  name: string;
  license_no: string | null;
  contact_email: string | null;
  website: string | null;
}

interface TakafulPolicy {
  id: string;
  provider_id: string;
  provider_name: string;
  policy_no: string;
  programme_name: string;
  coverage_type: 'general' | 'family' | 'motor' | 'marine' | 'fire' | 'cargo' | 'micro';
  contribution_kobo: string;
  coverage_amount_kobo: string;
  start_date: string;
  end_date: string;
  status: 'draft' | 'active' | 'expired' | 'cancelled';
  notes: string | null;
}

const today = () => new Date().toISOString().slice(0, 10);

export default function TakafulPage() {
  const toast = useToast();
  const [providers, setProviders] = useState<TakafulProvider[]>([]);
  const [policies, setPolicies] = useState<TakafulPolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const [providerId, setProviderId] = useState('');
  const [programmeName, setProgrammeName] = useState('');
  const [coverageType, setCoverageType] = useState<TakafulPolicy['coverage_type']>('general');
  const [contribution, setContribution] = useState('');
  const [coverageAmt, setCoverageAmt] = useState('');
  const [startDate, setStartDate] = useState(today());
  const [endDate, setEndDate] = useState('2027-12-31');
  const [notes, setNotes] = useState('');

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await api<{ providers: TakafulProvider[]; policies: TakafulPolicy[] }>(
        '/islamic/takaful',
      );
      setProviders(res.providers);
      setPolicies(res.policies);
      if (res.providers.length > 0 && !providerId) setProviderId(res.providers[0]!.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [providerId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const contribKobo = parseNairaToKobo(contribution);
    const covKobo = parseNairaToKobo(coverageAmt);
    if (contribKobo === null || covKobo === null) {
      toast('Enter valid contribution and coverage amounts', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/islamic/takaful/policies', {
        method: 'POST',
        body: {
          providerId,
          programmeName: programmeName.trim(),
          coverageType,
          contributionKobo: contribKobo.toString(),
          coverageAmountKobo: covKobo.toString(),
          startDate,
          endDate,
          notes: notes.trim() || undefined,
        },
      });
      toast('Takaful policy enrolled', 'success');
      setOpen(false);
      setProgrammeName('');
      setContribution('');
      setCoverageAmt('');
      setNotes('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(id: string, status: TakafulPolicy['status']) {
    setBusy(true);
    try {
      await api(`/islamic/takaful/policies/${id}`, { method: 'PATCH', body: { status } });
      toast(`Policy updated to ${status}`, 'info');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title="Takaful Coverage"
        sub="Browse approved NAICOM-licensed Takaful operators and manage your Shari'ah-compliant risk protection policies."
        actions={<Button onClick={() => setOpen(true)}>Enroll Takaful policy</Button>}
      />

      {error && <Alert tone="danger">{error}</Alert>}
      {loading && <Skeleton lines={5} />}

      {!loading && (
        <div style={{ display: 'grid', gap: 16 }}>
          <Card title="Recognised Takaful Providers">
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              {providers.map((p) => (
                <div
                  key={p.id}
                  style={{
                    border: '1px solid var(--border)',
                    borderRadius: 8,
                    padding: '10px 14px',
                    minWidth: 220,
                  }}
                >
                  <strong>{p.name}</strong>
                  <div className="small muted">{p.license_no ?? 'Licensed Operator'}</div>
                  {p.contact_email && <div className="small muted">{p.contact_email}</div>}
                </div>
              ))}
            </div>
          </Card>

          <Card title="Company Policies">
            {policies.length === 0 ? (
              <EmptyState title="No Takaful policies enrolled">
                Enroll a general, cargo, motor, or family Takaful policy above.
              </EmptyState>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Policy No</th>
                      <th>Programme</th>
                      <th>Provider</th>
                      <th>Type</th>
                      <th className="num">Contribution</th>
                      <th className="num">Coverage</th>
                      <th>Term</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {policies.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <code>{p.policy_no}</code>
                        </td>
                        <td>
                          <strong>{p.programme_name}</strong>
                        </td>
                        <td>{p.provider_name}</td>
                        <td>
                          <Badge tone="info">{p.coverage_type}</Badge>
                        </td>
                        <td className="num num-col">{formatNaira(p.contribution_kobo)}</td>
                        <td className="num num-col">{formatNaira(p.coverage_amount_kobo)}</td>
                        <td>
                          {p.start_date} → {p.end_date}
                        </td>
                        <td>
                          <StatusBadge status={p.status} />
                        </td>
                        <td>
                          {p.status === 'active' && (
                            <Button
                              small
                              variant="danger"
                              disabled={busy}
                              onClick={() => void setStatus(p.id, 'cancelled')}
                            >
                              Cancel
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Enroll Takaful policy">
        <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Takaful Provider"
            required
            value={providerId}
            onChange={(e) => setProviderId(e.target.value)}
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Programme / Plan name"
            required
            placeholder="e.g. Commercial Warehouse & Fire Takaful"
            value={programmeName}
            onChange={(e) => setProgrammeName(e.target.value)}
          />
          <SelectField
            label="Coverage type"
            value={coverageType}
            onChange={(e) => setCoverageType(e.target.value as TakafulPolicy['coverage_type'])}
          >
            <option value="general">General Business</option>
            <option value="fire">Fire &amp; Perils</option>
            <option value="cargo">Goods in Transit / Cargo</option>
            <option value="motor">Commercial Motor</option>
            <option value="marine">Marine</option>
            <option value="family">Family / Group Life</option>
            <option value="micro">Micro-Takaful</option>
          </SelectField>
          <MoneyField
            label="Annual Contribution"
            required
            value={contribution}
            onChange={(e) => setContribution(e.target.value)}
          />
          <MoneyField
            label="Sum Covered"
            required
            value={coverageAmt}
            onChange={(e) => setCoverageAmt(e.target.value)}
          />
          <div className="form-row">
            <TextField
              label="Start date"
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
            <TextField
              label="End date"
              type="date"
              required
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>
          <TextField
            label="Notes (optional)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Enroll policy
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
