'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  MoneyField,
  parseNairaToKobo,
  RowActions,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { act, ApiError, get, qs } from '@/lib/api';
import {
  FUNDING_PRODUCTS,
  FUNDING_STATUSES,
  type FundingApplicationStatus,
  type FundingConfig,
  type FundingProductKey,
} from '@/lib/funding-types';

interface AdminFundingAppRow {
  id: string;
  reference: string | null;
  companyName: string | null;
  submittingUserName: string | null;
  submittingUserEmail: string | null;
  productKey: FundingProductKey;
  productName: string;
  status: FundingApplicationStatus;
  requestedAmountKobo: number;
  eligibilityScore: number | null;
  materialCorrectionPending: boolean;
  submittedAt: string | null;
  createdAt: string;
}

interface SupplierReqRow {
  id: string;
  company_name: string;
  supplier_name: string;
  contact_person: string | null;
  phone: string | null;
  email: string | null;
  category: string;
  location: string | null;
  notes: string | null;
  status: string;
  review_notes: string | null;
  created_at: string;
}

const STATUS_TONE: Record<
  FundingApplicationStatus,
  'neutral' | 'info' | 'warning' | 'success' | 'danger'
> = {
  draft: 'neutral',
  submitted: 'info',
  under_review: 'info',
  additional_info_required: 'warning',
  approved: 'success',
  declined: 'danger',
  withdrawn: 'neutral',
};

export function FundingApplicationsWorkbench() {
  const toast = useToast();
  const router = useRouter();
  const [subTab, setSubTab] = useState<'queue' | 'suppliers' | 'config'>('queue');
  const [product, setProduct] = useState('all');
  const [status, setStatus] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [q, setQ] = useState('');
  const [apps, setApps] = useState<AdminFundingAppRow[] | null>(null);
  const [supReqs, setSupReqs] = useState<SupplierReqRow[] | null>(null);
  const [cfg, setCfg] = useState<FundingConfig | null>(null);
  const [microMaxNaira, setMicroMaxNaira] = useState('5000000');
  const [microSimplified, setMicroSimplified] = useState(true);
  const [durationsText, setDurationsText] = useState('6, 12, 18, 24, 36, 48, 60');
  const [approvalRolesText, setApprovalRolesText] = useState('super_admin, finance');
  const [savingCfg, setSavingCfg] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadQueue = useCallback(
    () =>
      get<{ applications: AdminFundingAppRow[] }>(
        `/admin/funding/applications${qs({ product, status, from, to, q })}`,
      )
        .then((r) => {
          setApps(r.applications);
          setError(null);
        })
        .catch((e: ApiError) => setError(e.message)),
    [product, status, from, to, q],
  );

  const loadSuppliers = useCallback(
    () =>
      get<{ requests: SupplierReqRow[] }>('/admin/funding/supplier-requests')
        .then((r) => setSupReqs(r.requests))
        .catch((e: ApiError) => setError(e.message)),
    [],
  );

  const loadConfig = useCallback(
    () =>
      get<FundingConfig>('/admin/funding/config')
        .then((c) => {
          setCfg(c);
          setMicroMaxNaira(String(Math.round(c.microMurabahaMaxKobo / 100)));
          setMicroSimplified(c.microMurabahaSimplified);
          setDurationsText(c.ijarahLeaseDurations.join(', '));
          setApprovalRolesText(c.approvalRoles.join(', '));
        })
        .catch((e: ApiError) => setError(e.message)),
    [],
  );

  useEffect(() => {
    if (subTab === 'queue') void loadQueue();
    if (subTab === 'suppliers') void loadSuppliers();
    if (subTab === 'config') void loadConfig();
  }, [subTab, loadQueue, loadSuppliers, loadConfig]);

  const reviewSupplier = async (id: string, nextStatus: 'invited' | 'verified' | 'rejected') => {
    try {
      await act('POST', `/admin/funding/supplier-requests/${id}/review`, { status: nextStatus });
      toast(`Supplier request marked as ${nextStatus}`, 'success');
      await loadSuppliers();
    } catch (e) {
      toast((e as Error).message, 'danger');
    }
  };

  const saveConfig = async (e: FormEvent) => {
    e.preventDefault();
    const maxKobo = parseNairaToKobo(microMaxNaira || '0');
    if (maxKobo === null || maxKobo <= 0n) {
      toast('Enter a valid positive Micro-Murabaha maximum limit.', 'danger');
      return;
    }
    const durations = durationsText
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
    if (durations.length === 0) {
      toast('Provide at least one positive Ijarah lease duration in months.', 'danger');
      return;
    }
    const roles = approvalRolesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    setSavingCfg(true);
    try {
      await act('PATCH', '/admin/funding/config', {
        microMurabahaMaxKobo: Number(maxKobo),
        microMurabahaSimplified: microSimplified,
        ijarahLeaseDurations: durations,
        approvalRoles: roles.length ? roles : ['super_admin', 'finance'],
      });
      toast('Funding configuration updated', 'success');
      await loadConfig();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setSavingCfg(false);
    }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="actions" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="segmented" role="group" aria-label="Application workbench views">
          <button
            type="button"
            aria-pressed={subTab === 'queue'}
            onClick={() => setSubTab('queue')}
          >
            8-Product Review Queue
          </button>
          <button
            type="button"
            aria-pressed={subTab === 'suppliers'}
            onClick={() => setSubTab('suppliers')}
          >
            Supplier Onboarding
          </button>
          <button
            type="button"
            aria-pressed={subTab === 'config'}
            onClick={() => setSubTab('config')}
          >
            Product Configuration
          </button>
        </div>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}

      {subTab === 'queue' && (
        <>
          <Card>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                gap: 12,
              }}
            >
              <TextField
                label="Search applicant or ref"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="FND-000001, business, name…"
              />
              <SelectField
                label="Product"
                value={product}
                onChange={(e) => setProduct(e.target.value)}
              >
                <option value="all">All products</option>
                {FUNDING_PRODUCTS.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="Status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="all">All active & decided</option>
                {FUNDING_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s.replace(/_/g, ' ')}
                  </option>
                ))}
              </SelectField>
              <TextField
                label="Submitted from"
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
              <TextField
                label="Submitted to"
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </div>
          </Card>

          {!apps ? (
            <Card>
              <Skeleton lines={5} />
            </Card>
          ) : apps.length === 0 ? (
            <Card>
              <EmptyState icon="hand-coins" title="No financing applications match these filters">
                Adjust search or status filters to inspect applications in another stage.
              </EmptyState>
            </Card>
          ) : (
            <Card>
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Reference</th>
                      <th>Business / Applicant</th>
                      <th>Product</th>
                      <th className="num-col">BAI Score</th>
                      <th className="num-col">Amount</th>
                      <th>Status</th>
                      <th>Submitted</th>
                      <th className="num-col">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {apps.map((a) => (
                      <tr key={a.id}>
                        <td className="num">
                          <strong>{a.reference ?? 'Draft'}</strong>
                        </td>
                        <td>
                          <div>
                            <strong>{a.companyName || '—'}</strong>
                          </div>
                          <div className="small muted">
                            {a.submittingUserName || a.submittingUserEmail || '—'}
                          </div>
                        </td>
                        <td>{a.productName}</td>
                        <td className="num-col num">
                          {a.eligibilityScore !== null ? a.eligibilityScore.toFixed(1) : '—'}
                        </td>
                        <td className="num-col money">
                          {formatNaira(String(a.requestedAmountKobo))}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <Badge tone={STATUS_TONE[a.status]}>
                              {a.status.replace(/_/g, ' ')}
                            </Badge>
                            {a.materialCorrectionPending && (
                              <Badge tone="warning">Awaiting confirmation</Badge>
                            )}
                          </div>
                        </td>
                        <td>
                          {a.submittedAt
                            ? new Date(a.submittedAt).toLocaleDateString('en-NG')
                            : new Date(a.createdAt).toLocaleDateString('en-NG')}
                        </td>
                        <td className="num-col">
                          <RowActions
                            title={a.reference ?? 'Draft application'}
                            sub={a.companyName ?? undefined}
                            actions={[
                              {
                                label: 'Open review',
                                icon: 'eye',
                                onSelect: () => router.push(`/funding/${a.id}`),
                              },
                            ]}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}

      {subTab === 'suppliers' && (
        <Card>
          <div className="card-head">
            <div>
              <h2>Supplier Registration Requests</h2>
              <p className="small muted">
                Requested by Murabaha / Micro-Murabaha applicants when a supplier is not yet in the
                Vendor Database.
              </p>
            </div>
          </div>
          {!supReqs ? (
            <Skeleton lines={4} />
          ) : supReqs.length === 0 ? (
            <EmptyState icon="store" title="No supplier registration requests">
              Supplier onboarding requests submitted from funding applications appear here.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Supplier</th>
                    <th>Requested by</th>
                    <th>Category / Location</th>
                    <th>Contact</th>
                    <th>Status</th>
                    <th className="num-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {supReqs.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <strong>{r.supplier_name}</strong>
                        {r.notes && <div className="small muted">{r.notes}</div>}
                      </td>
                      <td>{r.company_name}</td>
                      <td>
                        {r.category}
                        {r.location ? ` · ${r.location}` : ''}
                      </td>
                      <td>
                        <div>{r.contact_person ?? '—'}</div>
                        <div className="small muted">
                          {[r.phone, r.email].filter(Boolean).join(' · ')}
                        </div>
                      </td>
                      <td>
                        <Badge
                          tone={
                            r.status === 'verified'
                              ? 'success'
                              : r.status === 'rejected'
                                ? 'danger'
                                : 'info'
                          }
                        >
                          {r.status}
                        </Badge>
                      </td>
                      <td className="num-col">
                        <RowActions
                          title={r.supplier_name}
                          sub={r.company_name}
                          actions={[
                            {
                              label: 'Invite',
                              hidden: r.status !== 'pending',
                              onSelect: () => reviewSupplier(r.id, 'invited'),
                            },
                            {
                              label: 'Mark verified',
                              hidden: r.status === 'verified',
                              onSelect: () => reviewSupplier(r.id, 'verified'),
                            },
                            {
                              label: 'Reject',
                              danger: true,
                              hidden: r.status === 'rejected',
                              onSelect: () => reviewSupplier(r.id, 'rejected'),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {subTab === 'config' && (
        <Card>
          <div className="card-head">
            <div>
              <h2>Product & Review Workflow Configuration</h2>
              <p className="small muted">
                Configure Micro-Murabaha ceilings, Ijarah lease duration options, and authorised
                approval roles.
              </p>
            </div>
          </div>
          {!cfg ? (
            <Skeleton lines={4} />
          ) : (
            <form onSubmit={saveConfig} style={{ display: 'grid', gap: 14, maxInlineSize: 560 }}>
              <MoneyField
                label="Micro-Murabaha maximum financing limit (₦)"
                required
                value={microMaxNaira}
                onChange={(e) => setMicroMaxNaira(e.target.value)}
              />
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={microSimplified}
                  onChange={(e) => setMicroSimplified(e.target.checked)}
                />
                <span>Allow simplified fields (optional specifications) on Micro-Murabaha</span>
              </label>
              <TextField
                label="Ijarah preferred lease durations (months, comma-separated)"
                value={durationsText}
                onChange={(e) => setDurationsText(e.target.value)}
              />
              <TextField
                label="Authorised approval staff roles (comma-separated)"
                value={approvalRolesText}
                onChange={(e) => setApprovalRolesText(e.target.value)}
                hint="Defaults to super_admin, finance"
              />
              <div className="actions">
                <Button type="submit" loading={savingCfg}>
                  Save configuration
                </Button>
              </div>
            </form>
          )}
        </Card>
      )}
    </div>
  );
}
