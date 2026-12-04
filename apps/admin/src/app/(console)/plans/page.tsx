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
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { act, ApiError, get } from '@/lib/api';

interface PlanVersionRow {
  id: string;
  version: number;
  monthlyPriceKobo: string;
  yearlyPriceKobo: string;
  partnerMonthlyPriceKobo: string;
  partnerYearlyPriceKobo: string;
  isCurrent: boolean;
  subscribers: number;
  createdAt: string;
}

interface PlanRow {
  id: string;
  key: string;
  name: string;
  tier: 'starter' | 'growth' | 'enterprise' | 'foundation';
  description: string | null;
  userLimit: number | null;
  modules: string[];
  isActive: boolean;
  sortOrder: number;
  totalSubscribers: number;
  currentVersion: PlanVersionRow | null;
  versions: PlanVersionRow[];
}

export default function AdminPlansPage() {
  const toast = useToast();
  const [plans, setPlans] = useState<PlanRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Create plan modal
  const [createOpen, setCreateOpen] = useState(false);
  const [cKey, setCKey] = useState('');
  const [cName, setCName] = useState('');
  const [cTier, setCTier] = useState<'starter' | 'growth' | 'enterprise' | 'foundation'>('growth');
  const [cDesc, setCDesc] = useState('');
  const [cUserLimit, setCUserLimit] = useState('25');
  const [cModules, setCModules] = useState('accounting,inventory,crm,reports');
  const [cMonthly, setCMonthly] = useState('15000');
  const [cYearly, setCYearly] = useState('150000');
  const [cPartnerMonthly, setCPartnerMonthly] = useState('3000');
  const [cPartnerYearly, setCPartnerYearly] = useState('30000');

  // Edit plan metadata modal
  const [editTarget, setEditTarget] = useState<PlanRow | null>(null);
  const [eName, setEName] = useState('');
  const [eDesc, setEDesc] = useState('');
  const [eUserLimit, setEUserLimit] = useState('');
  const [eModules, setEModules] = useState('');
  const [eActive, setEActive] = useState<'true' | 'false'>('true');

  // Publish new price version modal
  const [verTarget, setVerTarget] = useState<PlanRow | null>(null);
  const [vMonthly, setVMonthly] = useState('');
  const [vYearly, setVYearly] = useState('');
  const [vPartnerMonthly, setVPartnerMonthly] = useState('');
  const [vPartnerYearly, setVPartnerYearly] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await get<{ plans: PlanRow[] }>('/admin/plans');
      setPlans(res.plans);
      setError(null);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 403
          ? 'Your role cannot manage subscription plans.'
          : (e as Error).message,
      );
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const m = parseNairaToKobo(cMonthly) ?? 0n;
      const y = parseNairaToKobo(cYearly) ?? 0n;
      const pm = parseNairaToKobo(cPartnerMonthly) ?? 0n;
      const py = parseNairaToKobo(cPartnerYearly) ?? 0n;
      await act('POST', '/admin/plans', {
        key: cKey.trim().toLowerCase(),
        name: cName.trim(),
        tier: cTier,
        description: cDesc.trim() || null,
        userLimit: cUserLimit.trim() ? Number(cUserLimit) : null,
        modules: cModules
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean),
        monthlyPriceKobo: Number(m),
        yearlyPriceKobo: Number(y),
        partnerMonthlyPriceKobo: Number(pm),
        partnerYearlyPriceKobo: Number(py),
      });
      toast('Plan created', 'success');
      setCreateOpen(false);
      setCKey('');
      setCName('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onEdit(e: FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setBusy(true);
    try {
      await act('PATCH', `/admin/plans/${editTarget.id}`, {
        name: eName.trim(),
        description: eDesc.trim() || null,
        userLimit: eUserLimit.trim() ? Number(eUserLimit) : null,
        modules: eModules
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean),
        isActive: eActive === 'true',
      });
      toast('Plan metadata updated', 'success');
      setEditTarget(null);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onPublishVersion(e: FormEvent) {
    e.preventDefault();
    if (!verTarget) return;
    setBusy(true);
    try {
      await act('POST', `/admin/plans/${verTarget.id}/versions`, {
        monthlyPriceKobo: Number(parseNairaToKobo(vMonthly) ?? 0n),
        yearlyPriceKobo: Number(parseNairaToKobo(vYearly) ?? 0n),
        partnerMonthlyPriceKobo: Number(parseNairaToKobo(vPartnerMonthly) ?? 0n),
        partnerYearlyPriceKobo: Number(parseNairaToKobo(vPartnerYearly) ?? 0n),
      });
      toast(`New pricing version published for ${verTarget.name}`, 'success');
      setVerTarget(null);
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
        title="Plans and Pricing"
        sub="Manage ERP subscription tiers, module entitlements, and versioned pricing. Existing subscribers keep their purchased version until they change plans (TRD 7.6)."
        actions={<Button onClick={() => setCreateOpen(true)}>New plan</Button>}
      />

      {error && <Alert tone="danger">{error}</Alert>}

      {!plans && !error && <Skeleton lines={6} />}

      {plans && plans.length === 0 && (
        <EmptyState icon="credit-card" title="No plans configured yet" />
      )}

      {plans && plans.length > 0 && (
        <div style={{ display: 'grid', gap: 16 }}>
          {plans.map((p) => (
            <Card key={p.id}>
              <div className="card-head">
                <div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <h2 style={{ margin: 0 }}>{p.name}</h2>
                    <Badge tone="neutral">{p.key}</Badge>
                    <Badge tone="info">{p.tier}</Badge>
                    <StatusBadge status={p.isActive ? 'active' : 'inactive'} />
                  </div>
                  {p.description && <p className="small muted">{p.description}</p>}
                  <p className="small muted" style={{ marginTop: 4 }}>
                    Users: {p.userLimit ?? 'Unlimited'} · Modules: {p.modules.join(', ')} ·{' '}
                    <strong>{p.totalSubscribers}</strong> active/trialing subscribers
                  </p>
                </div>
                <div className="actions">
                  <Button
                    small
                    variant="secondary"
                    onClick={() => {
                      setEditTarget(p);
                      setEName(p.name);
                      setEDesc(p.description ?? '');
                      setEUserLimit(p.userLimit ? String(p.userLimit) : '');
                      setEModules(p.modules.join(','));
                      setEActive(p.isActive ? 'true' : 'false');
                    }}
                  >
                    Edit details
                  </Button>
                  <Button
                    small
                    onClick={() => {
                      const cv = p.currentVersion;
                      setVerTarget(p);
                      setVMonthly(cv ? String(BigInt(cv.monthlyPriceKobo) / 100n) : '0');
                      setVYearly(cv ? String(BigInt(cv.yearlyPriceKobo) / 100n) : '0');
                      setVPartnerMonthly(
                        cv ? String(BigInt(cv.partnerMonthlyPriceKobo) / 100n) : '0',
                      );
                      setVPartnerYearly(
                        cv ? String(BigInt(cv.partnerYearlyPriceKobo) / 100n) : '0',
                      );
                    }}
                  >
                    Publish new price version
                  </Button>
                </div>
              </div>

              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Version</th>
                      <th className="num-col">Monthly</th>
                      <th className="num-col">Yearly</th>
                      <th className="num-col">Partner Monthly</th>
                      <th className="num-col">Partner Yearly</th>
                      <th className="num-col">Subscribers</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.versions.map((v) => (
                      <tr key={v.id}>
                        <td className="num">v{v.version}</td>
                        <td className="num num-col">{formatNaira(v.monthlyPriceKobo)}</td>
                        <td className="num num-col">{formatNaira(v.yearlyPriceKobo)}</td>
                        <td className="num num-col">{formatNaira(v.partnerMonthlyPriceKobo)}</td>
                        <td className="num num-col">{formatNaira(v.partnerYearlyPriceKobo)}</td>
                        <td className="num num-col">{v.subscribers}</td>
                        <td>
                          {v.isCurrent ? (
                            <Badge tone="success">Current</Badge>
                          ) : (
                            <Badge tone="neutral">Grandfathered</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        title="Create subscription plan"
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={onCreate} className="stack">
          <TextField
            label="Plan key"
            value={cKey}
            onChange={(e) => setCKey(e.target.value)}
            placeholder="growth-plus"
            required
          />
          <TextField
            label="Display name"
            value={cName}
            onChange={(e) => setCName(e.target.value)}
            placeholder="Growth Plus"
            required
          />
          <SelectField
            label="Tier"
            value={cTier}
            onChange={(e) => setCTier(e.target.value as typeof cTier)}
          >
            <option value="starter">Starter</option>
            <option value="growth">Growth</option>
            <option value="enterprise">Enterprise</option>
            <option value="foundation">Foundation / Non-profit</option>
          </SelectField>
          <TextAreaField
            label="Description"
            value={cDesc}
            onChange={(e) => setCDesc(e.target.value)}
          />
          <TextField
            label="User limit (blank = unlimited)"
            value={cUserLimit}
            onChange={(e) => setCUserLimit(e.target.value)}
          />
          <TextField
            label="Included modules (comma separated)"
            value={cModules}
            onChange={(e) => setCModules(e.target.value)}
            required
          />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <MoneyField
              label="Monthly price"
              value={cMonthly}
              onChange={(e) => setCMonthly(e.target.value)}
            />
            <MoneyField
              label="Yearly price"
              value={cYearly}
              onChange={(e) => setCYearly(e.target.value)}
            />
            <MoneyField
              label="Partner share (monthly)"
              value={cPartnerMonthly}
              onChange={(e) => setCPartnerMonthly(e.target.value)}
            />
            <MoneyField
              label="Partner share (yearly)"
              value={cPartnerYearly}
              onChange={(e) => setCPartnerYearly(e.target.value)}
            />
          </div>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button variant="secondary" type="button" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Create plan
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(editTarget)}
        title={`Edit plan: ${editTarget?.name ?? ''}`}
        onClose={() => setEditTarget(null)}
      >
        <form onSubmit={onEdit} className="stack">
          <TextField
            label="Name"
            value={eName}
            onChange={(e) => setEName(e.target.value)}
            required
          />
          <TextAreaField
            label="Description"
            value={eDesc}
            onChange={(e) => setEDesc(e.target.value)}
          />
          <TextField
            label="User limit (blank = unlimited)"
            value={eUserLimit}
            onChange={(e) => setEUserLimit(e.target.value)}
          />
          <TextField
            label="Modules (comma separated)"
            value={eModules}
            onChange={(e) => setEModules(e.target.value)}
            required
          />
          <SelectField
            label="Status"
            value={eActive}
            onChange={(e) => setEActive(e.target.value as 'true' | 'false')}
          >
            <option value="true">Active (available on pricing page)</option>
            <option value="false">Inactive (hidden from new signups)</option>
          </SelectField>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button variant="secondary" type="button" onClick={() => setEditTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save changes
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(verTarget)}
        title={`Publish new price version: ${verTarget?.name ?? ''}`}
        onClose={() => setVerTarget(null)}
      >
        <form onSubmit={onPublishVersion} className="stack">
          <Alert tone="info">
            Existing companies on earlier versions keep their rate until they switch plans. New
            subscriptions and plan changes use this new version.
          </Alert>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <MoneyField
              label="New monthly price"
              value={vMonthly}
              onChange={(e) => setVMonthly(e.target.value)}
            />
            <MoneyField
              label="New yearly price"
              value={vYearly}
              onChange={(e) => setVYearly(e.target.value)}
            />
            <MoneyField
              label="Partner monthly share"
              value={vPartnerMonthly}
              onChange={(e) => setVPartnerMonthly(e.target.value)}
            />
            <MoneyField
              label="Partner yearly share"
              value={vPartnerYearly}
              onChange={(e) => setVPartnerYearly(e.target.value)}
            />
          </div>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button variant="secondary" type="button" onClick={() => setVerTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Publish version
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
