'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHead,
  SelectField,
  Skeleton,
  Stat,
  StatusBadge,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Drawer,
  eachOf,
  PAGE_SIZE,
  Pager,
  SectionTabs,
  SelectionBar,
  useSelection,
} from '@/components/console';
import { act, ApiError, get } from '@/lib/api';

interface AdminVendorRow {
  id: string;
  tenant_id: string;
  company_name: string;
  vendor_code: string;
  trading_name: string;
  category: string;
  state: string | null;
  tier: string;
  subscription_status: string;
  verification_status: string;
  compliance_restricted: boolean;
  restriction_reason: string | null;
  featured: boolean;
  rating_avg: string;
  review_count: number;
  product_count: number;
}

interface AdminComplaintRow {
  id: string;
  vendor_name: string;
  complainant_name: string;
  category: string;
  description: string;
  evidence_reference: string | null;
  status: string;
  resolution_note: string | null;
}

interface AdminReviewRow {
  id: string;
  vendor_name: string;
  reviewer_name: string;
  source_type: string;
  overall_rating: string;
  comment: string;
  status: 'published' | 'hidden';
  moderation_reason: string | null;
}

interface RankingConfig {
  relevance_weight: number;
  rating_weight: number;
  response_weight: number;
  reliability_weight: number;
  tier_weight: number;
  erp_loyalty_discount_bps: number;
  grace_period_days: number;
}

interface VendorAnalytics {
  total_vendors: number;
  approved_vendors: number;
  featured_vendors: number;
  total_products: number;
  synced_products: number;
  open_complaints: number;
  published_reviews: number;
  total_enquiries: number;
}

export default function AdminVendorsPage() {
  const toast = useToast();
  const [tab, setTab] = useState<'vendors' | 'complaints' | 'reviews' | 'ranking'>('vendors');
  const [status, setStatus] = useState<'all' | 'pending' | 'approved' | 'suspended'>('all');
  const [featuredFilter, setFeaturedFilter] = useState<'all' | 'featured' | 'not_featured'>('all');
  const [tierFilter, setTierFilter] = useState<'all' | 'standard' | 'premium'>('all');
  const [rows, setRows] = useState<AdminVendorRow[] | null>(null);
  const [complaints, setComplaints] = useState<AdminComplaintRow[] | null>(null);
  const [reviews, setReviews] = useState<AdminReviewRow[] | null>(null);
  // one page of each queue, and how many there are in all (OPS-04)
  const [vOff, setVOff] = useState(0);
  const [cOff, setCOff] = useState(0);
  const [rOff, setROff] = useState(0);
  const [totals, setTotals] = useState<{ v?: number; c?: number; r?: number }>({});
  const [analytics, setAnalytics] = useState<VendorAnalytics | null>(null);
  const [cfg, setCfg] = useState<RankingConfig>({
    relevance_weight: 40,
    rating_weight: 25,
    response_weight: 15,
    reliability_weight: 10,
    tier_weight: 10,
    erp_loyalty_discount_bps: 2000,
    grace_period_days: 7,
  });

  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [suspending, setSuspending] = useState<AdminVendorRow | null>(null);
  const [reason, setReason] = useState('');
  // the vendor open in the review panel (ADM-03)
  const [viewing, setViewing] = useState<AdminVendorRow | null>(null);
  // ticked vendors and the shared reason for suspending them together (ADM-04)
  const sel = useSelection();
  const [bulkSuspend, setBulkSuspend] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Complaint modal
  const [compTarget, setCompTarget] = useState<AdminComplaintRow | null>(null);
  const [compStatus, setCompStatus] = useState<'investigating' | 'resolved' | 'dismissed'>(
    'resolved',
  );
  const [compAction, setCompAction] = useState<'none' | 'warning' | 'suspend_vendor'>('none');
  const [compNote, setCompNote] = useState('');

  // Review moderation modal
  const [modTarget, setModTarget] = useState<AdminReviewRow | null>(null);
  const [modStatus, setModStatus] = useState<'published' | 'hidden'>('hidden');
  const [modReason, setModReason] = useState('');

  const load = useCallback(async () => {
    try {
      const [vR, cR, rR, cfgR, anR] = await Promise.all([
        get<{ vendors: AdminVendorRow[]; total: number }>(
          `/admin/vendors?status=${status}&featured=${featuredFilter}&tier=${tierFilter}&limit=${PAGE_SIZE}&offset=${vOff}`,
        ),
        get<{ complaints: AdminComplaintRow[]; total: number }>(
          `/admin/vendors/complaints?limit=${PAGE_SIZE}&offset=${cOff}`,
        ),
        get<{ reviews: AdminReviewRow[]; total: number }>(
          `/admin/vendors/reviews?limit=${PAGE_SIZE}&offset=${rOff}`,
        ),
        get<{ config: RankingConfig | null }>(`/admin/vendors/ranking-config`),
        get<{ analytics: VendorAnalytics }>(`/admin/vendors/analytics`),
      ]);
      setRows(vR.vendors);
      sel.clear();
      setComplaints(cR.complaints);
      setReviews(rR.reviews);
      setTotals({ v: vR.total, c: cR.total, r: rR.total });
      if (cfgR.config) setCfg(cfgR.config);
      setAnalytics(anR.analytics);
      setError(null);
    } catch (e) {
      setError((e as ApiError).message);
    }
  }, [status, featuredFilter, tierFilter, vOff, cOff, rOff]);

  useEffect(() => {
    void load();
  }, [load]);

  const runAction = async (
    v: AdminVendorRow,
    action: 'approve' | 'reactivate' | 'feature' | 'unfeature',
  ) => {
    setBusyId(v.id);
    try {
      await act('POST', `/admin/vendors/${v.id}/review`, { action });
      toast(`${v.trading_name} updated (${action})`, 'success');
      await load();
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const tickedVendors = (rows ?? []).filter((v) => sel.has(v.id));
  const actOnTicked = async (kind: 'approve' | 'suspend') => {
    const targets = tickedVendors.filter((v) =>
      kind === 'approve' ? v.verification_status !== 'approved' : !v.compliance_restricted,
    );
    setBulkBusy(true);
    const { done, failed } = await eachOf(
      targets.map((v) => v.id),
      (id) =>
        act('POST', `/admin/vendors/${id}/review`, {
          action: kind,
          ...(kind === 'suspend' ? { reason } : {}),
        }),
    );
    setBulkBusy(false);
    setBulkSuspend(false);
    setReason('');
    toast(
      `${kind === 'approve' ? 'Approved' : 'Suspended'} ${done}${failed ? `, ${failed} could not be changed` : ''}`,
      failed ? 'danger' : 'success',
    );
    await load();
  };

  const suspend = async (e: FormEvent) => {
    e.preventDefault();
    if (!suspending) return;
    setBusyId(suspending.id);
    try {
      await act('POST', `/admin/vendors/${suspending.id}/review`, { action: 'suspend', reason });
      toast(`${suspending.trading_name} suspended from Vendor Database`, 'info');
      setSuspending(null);
      setReason('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const resolveComplaint = async (e: FormEvent) => {
    e.preventDefault();
    if (!compTarget) return;
    setBusyId(compTarget.id);
    try {
      await act('POST', `/admin/vendors/complaints/${compTarget.id}/resolve`, {
        status: compStatus,
        actionTaken: compAction,
        resolutionNote: compNote,
      });
      toast('Complaint updated', 'success');
      setCompTarget(null);
      setCompNote('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const moderateReview = async (e: FormEvent) => {
    e.preventDefault();
    if (!modTarget) return;
    setBusyId(modTarget.id);
    try {
      await act('POST', `/admin/vendors/reviews/${modTarget.id}/moderate`, {
        status: modStatus,
        reason: modReason,
      });
      toast('Review moderation applied', 'success');
      setModTarget(null);
      setModReason('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const saveConfig = async (e: FormEvent) => {
    e.preventDefault();
    setBusyId('cfg');
    try {
      await act('PATCH', '/admin/vendors/ranking-config', {
        relevanceWeight: cfg.relevance_weight,
        ratingWeight: cfg.rating_weight,
        responseWeight: cfg.response_weight,
        reliabilityWeight: cfg.reliability_weight,
        tierWeight: cfg.tier_weight,
        erpLoyaltyDiscountBps: cfg.erp_loyalty_discount_bps,
        gracePeriodDays: cfg.grace_period_days,
      });
      toast('Vendor ranking configuration saved', 'success');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <PageHead
        title="Vendor Management"
        sub="Approve, feature, investigate complaints, moderate reviews, and tune Barakah Vendor Network ranking."
      />

      <SectionTabs
        label="Vendor sections"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'vendors', label: 'Vendors', icon: 'store' },
          { key: 'complaints', label: 'Complaints', icon: 'flag', count: totals.c },
          { key: 'reviews', label: 'Reviews', icon: 'sparkles', count: totals.r },
          { key: 'ranking', label: 'Ranking & analytics', icon: 'trending-up' },
        ]}
      />
      {error && <Alert tone="danger">{error}</Alert>}

      {tab === 'vendors' && (
        <>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 12,
              alignItems: 'flex-end',
              marginBlockEnd: 12,
            }}
          >
            <div className="segmented">
              {(['all', 'pending', 'approved', 'suspended'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={status === s}
                  onClick={() => {
                    setStatus(s);
                    setVOff(0);
                  }}
                >
                  {s[0]!.toUpperCase() + s.slice(1)}
                </button>
              ))}
            </div>
            <div style={{ minWidth: 160 }}>
              <SelectField
                label="Featured"
                value={featuredFilter}
                onChange={(e) => {
                  setFeaturedFilter(e.target.value as 'all' | 'featured' | 'not_featured');
                  setVOff(0);
                }}
              >
                <option value="all">All vendors</option>
                <option value="featured">Featured only</option>
                <option value="not_featured">Not featured</option>
              </SelectField>
            </div>
            <div style={{ minWidth: 150 }}>
              <SelectField
                label="Tier"
                value={tierFilter}
                onChange={(e) => {
                  setTierFilter(e.target.value as 'all' | 'standard' | 'premium');
                  setVOff(0);
                }}
              >
                <option value="all">All tiers</option>
                <option value="standard">Standard</option>
                <option value="premium">Premium</option>
              </SelectField>
            </div>
          </div>
          {!rows ? (
            <Card>
              <Skeleton />
            </Card>
          ) : rows.length === 0 ? (
            <Card>
              <EmptyState icon="store" title="No vendors in this filter">
                Onboarded Barakah Vendor Network members will appear here for verification and
                governance.
              </EmptyState>
            </Card>
          ) : (
            <Card>
              <SelectionBar count={tickedVendors.length} noun="vendors" onClear={sel.clear}>
                <Button small loading={bulkBusy} onClick={() => void actOnTicked('approve')}>
                  <Icon name="check" size="sm" />
                  Approve ticked
                </Button>
                <Button small variant="secondary" onClick={() => setBulkSuspend(true)}>
                  Suspend ticked
                </Button>
              </SelectionBar>
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th className="check-cell">
                        <input
                          type="checkbox"
                          aria-label="Tick every vendor on this page"
                          checked={rows.length > 0 && tickedVendors.length === rows.length}
                          onChange={(e) =>
                            sel.setAll(
                              rows.map((v) => v.id),
                              e.target.checked,
                            )
                          }
                        />
                      </th>
                      <th>Vendor / Org</th>
                      <th>Category &amp; Location</th>
                      <th>Tier</th>
                      <th className="num-col">Ratings</th>
                      <th className="num-col">Products</th>
                      <th>Verification</th>
                      <th className="num-col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((v) => (
                      <tr key={v.id}>
                        <td className="check-cell">
                          <input
                            type="checkbox"
                            aria-label={`Tick ${v.trading_name}`}
                            checked={sel.has(v.id)}
                            onChange={() => sel.toggle(v.id)}
                          />
                        </td>
                        <td>
                          <strong>{v.trading_name}</strong>
                          <div className="small muted">
                            {v.vendor_code} · {v.company_name}
                          </div>
                        </td>
                        <td>
                          {v.category}
                          {v.state ? ` · ${v.state}` : ''}
                        </td>
                        <td>
                          <Badge tone="neutral">{v.tier.toUpperCase()}</Badge>
                          {v.featured && <Badge tone="warning">Featured</Badge>}
                        </td>
                        <td className="num-col num">
                          {v.review_count > 0 ? (
                            <>
                              <strong>★ {Number(v.rating_avg || 0).toFixed(1)}</strong>{' '}
                              <span className="small muted">({v.review_count})</span>
                            </>
                          ) : (
                            <span className="small muted">—</span>
                          )}
                        </td>
                        <td className="num-col num">{v.product_count}</td>
                        <td>
                          {v.compliance_restricted ? (
                            <Badge tone="danger">Suspended</Badge>
                          ) : (
                            <Badge
                              tone={v.verification_status === 'approved' ? 'success' : 'warning'}
                            >
                              {v.verification_status}
                            </Badge>
                          )}
                        </td>
                        <td className="num-col">
                          <div className="actions" style={{ justifyContent: 'flex-end' }}>
                            <Button small variant="secondary" onClick={() => setViewing(v)}>
                              <Icon name="eye" size="sm" />
                              Review
                            </Button>
                            {v.verification_status !== 'approved' && (
                              <Button
                                small
                                loading={busyId === v.id}
                                onClick={() => runAction(v, 'approve')}
                              >
                                Approve
                              </Button>
                            )}
                            <Button
                              small
                              variant="secondary"
                              loading={busyId === v.id}
                              onClick={() => runAction(v, v.featured ? 'unfeature' : 'feature')}
                            >
                              {v.featured ? 'Unfeature' : 'Feature'}
                            </Button>
                            {v.compliance_restricted ? (
                              <Button
                                small
                                variant="secondary"
                                loading={busyId === v.id}
                                onClick={() => runAction(v, 'reactivate')}
                              >
                                Reactivate
                              </Button>
                            ) : (
                              <Button
                                small
                                variant="secondary"
                                onClick={() => {
                                  setSuspending(v);
                                  setReason('');
                                }}
                              >
                                Suspend
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager total={totals.v} offset={vOff} onChange={setVOff} noun="vendors" />
            </Card>
          )}
        </>
      )}

      {tab === 'complaints' && (
        <Card>
          <div className="card-head">
            <h2>Vendor Complaints Investigation</h2>
          </div>
          {!complaints ? (
            <Skeleton />
          ) : complaints.length === 0 ? (
            <EmptyState icon="shield-check" title="No vendor complaints">
              Buyer complaints filed against vendors will appear here.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Vendor</th>
                    <th>Complainant</th>
                    <th>Category &amp; Details</th>
                    <th>Status</th>
                    <th className="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {complaints.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <strong>{c.vendor_name}</strong>
                      </td>
                      <td>{c.complainant_name}</td>
                      <td>
                        <div>{c.category.replace(/_/g, ' ')}</div>
                        <div className="small muted">{c.description}</div>
                      </td>
                      <td>
                        <StatusBadge status={c.status} />
                      </td>
                      <td className="num-col">
                        <Button
                          small
                          variant="secondary"
                          onClick={() => {
                            setCompTarget(c);
                            setCompNote(c.resolution_note ?? '');
                          }}
                        >
                          Investigate
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pager total={totals.c} offset={cOff} onChange={setCOff} noun="complaints" />
        </Card>
      )}

      {tab === 'reviews' && (
        <Card>
          <div className="card-head">
            <h2>Transaction-Verified Reviews Moderation</h2>
          </div>
          {!reviews ? (
            <Skeleton />
          ) : reviews.length === 0 ? (
            <EmptyState icon="sparkles" title="No reviews submitted yet" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Vendor</th>
                    <th>Reviewer</th>
                    <th className="num-col">Rating</th>
                    <th>Comment</th>
                    <th>Status</th>
                    <th className="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {reviews.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <strong>{r.vendor_name}</strong>
                      </td>
                      <td>
                        <div>{r.reviewer_name}</div>
                        <div className="small muted">via {r.source_type}</div>
                      </td>
                      <td className="num num-col">{r.overall_rating} / 5</td>
                      <td>{r.comment}</td>
                      <td>
                        <StatusBadge status={r.status} />
                      </td>
                      <td className="num-col">
                        <Button
                          small
                          variant="secondary"
                          onClick={() => {
                            setModTarget(r);
                            setModStatus(r.status === 'published' ? 'hidden' : 'published');
                            setModReason('');
                          }}
                        >
                          {r.status === 'published' ? 'Hide' : 'Restore'}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pager total={totals.r} offset={rOff} onChange={setROff} noun="reviews" />
        </Card>
      )}

      {tab === 'ranking' && (
        <div style={{ display: 'grid', gap: 16 }}>
          {analytics && (
            <div className="stats">
              <Stat
                label="Total Vendors"
                value={String(analytics.total_vendors)}
                icon="store"
                hint={`${analytics.approved_vendors} approved · ${analytics.featured_vendors} featured`}
              />
              <Stat
                label="Published Items"
                value={String(analytics.total_products)}
                icon="package"
                hint={`${analytics.synced_products} ERP-synced`}
              />
              <Stat
                label="Enquiries & Reviews"
                value={`${analytics.total_enquiries} / ${analytics.published_reviews}`}
                icon="inbox"
                hint={`${analytics.open_complaints} open complaints`}
              />
            </div>
          )}

          <Card title="Configurable Ranking Weights (must sum to 100%) & Loyalty Settings">
            <form onSubmit={saveConfig} className="form-grid">
              <TextField
                label="Relevance weight (%)"
                type="number"
                value={String(cfg.relevance_weight)}
                onChange={(e) => setCfg({ ...cfg, relevance_weight: Number(e.target.value) })}
              />
              <TextField
                label="Rating weight (%)"
                type="number"
                value={String(cfg.rating_weight)}
                onChange={(e) => setCfg({ ...cfg, rating_weight: Number(e.target.value) })}
              />
              <TextField
                label="Response rate weight (%)"
                type="number"
                value={String(cfg.response_weight)}
                onChange={(e) => setCfg({ ...cfg, response_weight: Number(e.target.value) })}
              />
              <TextField
                label="Reliability weight (%)"
                type="number"
                value={String(cfg.reliability_weight)}
                onChange={(e) => setCfg({ ...cfg, reliability_weight: Number(e.target.value) })}
              />
              <TextField
                label="Tier weight (%)"
                type="number"
                value={String(cfg.tier_weight)}
                onChange={(e) => setCfg({ ...cfg, tier_weight: Number(e.target.value) })}
              />
              <TextField
                label="ERP loyalty discount (bps, 2000 = 20%)"
                type="number"
                value={String(cfg.erp_loyalty_discount_bps)}
                onChange={(e) =>
                  setCfg({ ...cfg, erp_loyalty_discount_bps: Number(e.target.value) })
                }
              />
              <TextField
                label="Grace period (days)"
                type="number"
                value={String(cfg.grace_period_days)}
                onChange={(e) => setCfg({ ...cfg, grace_period_days: Number(e.target.value) })}
              />
              <div className="full actions" style={{ justifyContent: 'flex-end' }}>
                <Button type="submit" loading={busyId === 'cfg'}>
                  Save ranking configuration
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      <Modal
        open={bulkSuspend}
        onClose={() => setBulkSuspend(false)}
        title={`Suspend ${tickedVendors.length} vendor${tickedVendors.length === 1 ? '' : 's'}?`}
        sub="They leave the Vendor Network until reactivated. Each vendor sees this reason."
      >
        <form
          className="stack-form"
          onSubmit={(e) => {
            e.preventDefault();
            void actOnTicked('suspend');
          }}
        >
          <TextField
            label="Reason"
            required
            minLength={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setBulkSuspend(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={bulkBusy}>
              Suspend all
            </Button>
          </div>
        </form>
      </Modal>

      <Drawer
        open={Boolean(viewing)}
        onClose={() => setViewing(null)}
        title={viewing?.trading_name ?? ''}
        sub={viewing ? `${viewing.vendor_code} · ${viewing.company_name}` : undefined}
        footer={
          viewing && (
            <>
              {viewing.compliance_restricted ? (
                <Button
                  variant="secondary"
                  loading={busyId === viewing.id}
                  onClick={() => void runAction(viewing, 'reactivate').then(() => setViewing(null))}
                >
                  Reactivate
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSuspending(viewing);
                    setReason('');
                    setViewing(null);
                  }}
                >
                  Suspend
                </Button>
              )}
              <Button
                variant="secondary"
                loading={busyId === viewing.id}
                onClick={() =>
                  void runAction(viewing, viewing.featured ? 'unfeature' : 'feature').then(() =>
                    setViewing(null),
                  )
                }
              >
                {viewing.featured ? 'Unfeature' : 'Feature'}
              </Button>
              {viewing.verification_status !== 'approved' && (
                <Button
                  loading={busyId === viewing.id}
                  onClick={() => void runAction(viewing, 'approve').then(() => setViewing(null))}
                >
                  <Icon name="check" size="sm" />
                  Approve
                </Button>
              )}
            </>
          )
        }
      >
        {viewing && (
          <>
            {viewing.compliance_restricted && (
              <Alert tone="danger">
                Suspended{viewing.restriction_reason ? `: ${viewing.restriction_reason}` : '.'}
              </Alert>
            )}
            <section className="drawer-section">
              <h3>Profile</h3>
              <dl className="kv">
                <dt>Business</dt>
                <dd>
                  <Link className="link" href={`/companies/${viewing.tenant_id}`}>
                    {viewing.company_name}
                  </Link>
                </dd>
                <dt>Category</dt>
                <dd>
                  {viewing.category}
                  {viewing.state ? ` · ${viewing.state}` : ''}
                </dd>
                <dt>Tier</dt>
                <dd>
                  {viewing.tier.toUpperCase()}
                  {viewing.featured ? ' · Featured' : ''}
                </dd>
                <dt>Subscription</dt>
                <dd>{viewing.subscription_status.replace(/_/g, ' ')}</dd>
                <dt>Verification</dt>
                <dd>
                  <Badge tone={viewing.verification_status === 'approved' ? 'success' : 'warning'}>
                    {viewing.verification_status}
                  </Badge>
                </dd>
              </dl>
            </section>
            <section className="drawer-section">
              <h3>Standing</h3>
              <dl className="kv">
                <dt>Rating</dt>
                <dd>
                  {Number(viewing.rating_avg).toFixed(1)} from {viewing.review_count} review
                  {viewing.review_count === 1 ? '' : 's'}
                </dd>
                <dt>Products listed</dt>
                <dd>{viewing.product_count}</dd>
                <dt>Open complaints</dt>
                <dd>
                  {
                    (complaints ?? []).filter(
                      (c) =>
                        c.vendor_name === viewing.trading_name &&
                        !['resolved', 'dismissed'].includes(c.status),
                    ).length
                  }
                </dd>
              </dl>
            </section>
          </>
        )}
      </Drawer>

      <Modal open={Boolean(suspending)} onClose={() => setSuspending(null)} title="Suspend vendor">
        <form onSubmit={suspend} style={{ display: 'grid', gap: 14 }}>
          <TextField
            label="Compliance reason"
            name="reason"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Misleading stock listing or pending complaint investigation"
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setSuspending(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={busyId === suspending?.id}>
              Suspend vendor
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(compTarget)}
        onClose={() => setCompTarget(null)}
        title="Resolve Vendor Complaint"
      >
        <form onSubmit={resolveComplaint} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Status"
            value={compStatus}
            onChange={(e) =>
              setCompStatus(e.target.value as 'investigating' | 'resolved' | 'dismissed')
            }
          >
            <option value="investigating">Investigating</option>
            <option value="resolved">Resolved</option>
            <option value="dismissed">Dismissed</option>
          </SelectField>
          <SelectField
            label="Governance action"
            value={compAction}
            onChange={(e) => setCompAction(e.target.value as 'none' | 'warning' | 'suspend_vendor')}
          >
            <option value="none">No restriction</option>
            <option value="warning">Formal warning</option>
            <option value="suspend_vendor">Suspend vendor</option>
          </SelectField>
          <TextAreaField
            label="Resolution note"
            required
            rows={3}
            value={compNote}
            onChange={(e) => setCompNote(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setCompTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === compTarget?.id}>
              Save decision
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(modTarget)}
        onClose={() => setModTarget(null)}
        title="Moderate Vendor Review"
      >
        <form onSubmit={moderateReview} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Visibility"
            value={modStatus}
            onChange={(e) => setModStatus(e.target.value as 'published' | 'hidden')}
          >
            <option value="hidden">Hide review</option>
            <option value="published">Publish review</option>
          </SelectField>
          <TextAreaField
            label="Moderation reason (audited)"
            required
            rows={3}
            value={modReason}
            onChange={(e) => setModReason(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setModTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === modTarget?.id}>
              Apply moderation
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
