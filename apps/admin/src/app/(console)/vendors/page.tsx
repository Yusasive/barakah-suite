'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Icon,
  Modal,
  PageHead,
  RowActions,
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
  Toolbar,
  useSelection,
} from '@/components/console';
import { act, ApiError, get, qs } from '@/lib/api';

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
  pending_vendors: number;
  suspended_vendors: number;
  featured_vendors: number;
  total_products: number;
  synced_products: number;
  open_complaints: number;
  published_reviews: number;
  total_enquiries: number;
}

type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

/** One status per vendor: a suspension outranks the verification state. */
function vendorStatus(v: { compliance_restricted: boolean; verification_status: string }): {
  label: string;
  tone: Tone;
} {
  if (v.compliance_restricted) return { label: 'Suspended', tone: 'danger' };
  if (v.verification_status === 'approved') return { label: 'Approved', tone: 'success' };
  if (v.verification_status === 'rejected') return { label: 'Rejected', tone: 'danger' };
  return { label: 'Awaiting verification', tone: 'warning' };
}

const dateOf = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })
    : '—';

interface VendorDetail {
  vendor: Record<string, unknown> & {
    business_type: string | null;
    description: string | null;
    contact_phone: string | null;
    whatsapp_phone: string | null;
    contact_email: string | null;
    website: string | null;
    lga: string | null;
    address: string | null;
    delivery_policy: string | null;
    return_policy: string | null;
    subscription_status: string;
    subscription_ends_at: string | null;
    published: boolean;
    profile_views: number;
    enquiry_count: number;
    created_at: string;
  };
  products: Array<{
    id: string;
    name: string;
    sku: string | null;
    unit_price: string | null;
    available_qty: string | null;
    is_service: boolean;
    status: string;
  }>;
  reviews: Array<{
    id: string;
    overall_rating: string;
    comment: string;
    status: string;
    created_at: string;
  }>;
  complaints: Array<{
    id: string;
    category: string;
    description: string;
    status: string;
    created_at: string;
  }>;
}

/** The vendor review panel: the row's summary straight away, then the full record once it loads. */
function VendorDetailBody({ row }: { row: AdminVendorRow }) {
  const [d, setD] = useState<VendorDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setD(null);
    get<VendorDetail>(`/admin/vendors/${row.id}`)
      .then(setD)
      .catch((e: ApiError) => setErr(e.message));
  }, [row.id]);
  const st = vendorStatus(row);
  const v = d?.vendor;
  return (
    <>
      {row.compliance_restricted && (
        <Alert tone="danger">
          Suspended{row.restriction_reason ? `: ${row.restriction_reason}` : '.'}
        </Alert>
      )}
      <div className="vendor-summary">
        <div>
          <span className="small muted">Status</span>
          <Badge tone={st.tone}>{st.label}</Badge>
        </div>
        <div>
          <span className="small muted">Tier</span>
          <strong>
            {row.tier[0]!.toUpperCase() + row.tier.slice(1)}
            {row.featured ? ' · Featured' : ''}
          </strong>
        </div>
        <div>
          <span className="small muted">Rating</span>
          <strong>
            {row.review_count
              ? `${Number(row.rating_avg).toFixed(1)} / 5 (${row.review_count})`
              : 'No reviews'}
          </strong>
        </div>
        <div>
          <span className="small muted">Products</span>
          <strong>{row.product_count}</strong>
        </div>
      </div>

      {err && <Alert tone="danger">{err}</Alert>}
      {!d && !err && <Skeleton lines={6} />}

      {v && (
        <>
          <section className="drawer-section">
            <h3>Business</h3>
            <dl className="kv">
              <dt>Registered business</dt>
              <dd>
                <Link className="link" href={`/companies/${row.tenant_id}`}>
                  {row.company_name}
                </Link>
              </dd>
              {v.business_type && (
                <>
                  <dt>Type</dt>
                  <dd>{v.business_type}</dd>
                </>
              )}
              <dt>Category</dt>
              <dd>{row.category}</dd>
              <dt>Location</dt>
              <dd>{[v.address, v.lga, row.state].filter(Boolean).join(', ') || '—'}</dd>
              <dt>Listed since</dt>
              <dd>{dateOf(v.created_at)}</dd>
              <dt>Subscription</dt>
              <dd>
                {v.subscription_status.replace(/_/g, ' ')}
                {v.subscription_ends_at ? ` · until ${dateOf(v.subscription_ends_at)}` : ''}
              </dd>
              <dt>Visibility</dt>
              <dd>
                {v.published ? 'Published' : 'Hidden'} · {v.profile_views} views · {v.enquiry_count}{' '}
                enquiries
              </dd>
            </dl>
            {v.description && <p className="small">{v.description}</p>}
          </section>

          <section className="drawer-section">
            <h3>Contact</h3>
            <dl className="kv">
              <dt>Email</dt>
              <dd>
                {v.contact_email ? (
                  <a className="link" href={`mailto:${v.contact_email}`}>
                    {v.contact_email}
                  </a>
                ) : (
                  '—'
                )}
              </dd>
              <dt>Phone</dt>
              <dd>{v.contact_phone ?? '—'}</dd>
              {v.whatsapp_phone && (
                <>
                  <dt>WhatsApp</dt>
                  <dd>{v.whatsapp_phone}</dd>
                </>
              )}
              {v.website && (
                <>
                  <dt>Website</dt>
                  <dd>{v.website}</dd>
                </>
              )}
            </dl>
          </section>

          {(v.delivery_policy || v.return_policy) && (
            <section className="drawer-section">
              <h3>Policies</h3>
              <dl className="kv">
                {v.delivery_policy && (
                  <>
                    <dt>Delivery</dt>
                    <dd>{v.delivery_policy}</dd>
                  </>
                )}
                {v.return_policy && (
                  <>
                    <dt>Returns</dt>
                    <dd>{v.return_policy}</dd>
                  </>
                )}
              </dl>
            </section>
          )}

          <section className="drawer-section">
            <h3>
              Products ({d.products.length}
              {d.products.length === 25 ? '+' : ''})
            </h3>
            {d.products.length === 0 ? (
              <p className="small muted">No products listed yet.</p>
            ) : (
              <ul className="vendor-list">
                {d.products.map((p) => (
                  <li key={p.id}>
                    <span>
                      {p.name}
                      {p.sku && <span className="small muted"> · {p.sku}</span>}
                    </span>
                    <span className="small nowrap">
                      {p.unit_price ? formatNaira(p.unit_price) : '—'}
                      {!p.is_service && p.available_qty !== null && (
                        <span className="muted"> · {Number(p.available_qty)} in stock</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="drawer-section">
            <h3>Recent reviews</h3>
            {d.reviews.length === 0 ? (
              <p className="small muted">No reviews yet.</p>
            ) : (
              <ul className="vendor-list">
                {d.reviews.map((r) => (
                  <li key={r.id}>
                    <span>
                      <strong>{Number(r.overall_rating).toFixed(1)}</strong>{' '}
                      <span className="small">{r.comment}</span>
                    </span>
                    <span className="small muted nowrap">
                      {dateOf(r.created_at)}
                      {r.status === 'hidden' ? ' · hidden' : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="drawer-section">
            <h3>Complaints</h3>
            {d.complaints.length === 0 ? (
              <p className="small muted">No complaints.</p>
            ) : (
              <ul className="vendor-list">
                {d.complaints.map((c) => (
                  <li key={c.id}>
                    <span>
                      <strong>{c.category.replace(/_/g, ' ')}</strong>{' '}
                      <span className="small muted">{c.description}</span>
                    </span>
                    <StatusBadge status={c.status} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </>
  );
}

export default function AdminVendorsPage() {
  const toast = useToast();
  const [tab, setTab] = useState<'vendors' | 'complaints' | 'reviews' | 'ranking'>('vendors');
  const [status, setStatus] = useState<'all' | 'pending' | 'approved' | 'suspended'>('all');
  const [featuredFilter, setFeaturedFilter] = useState<'all' | 'featured' | 'not_featured'>('all');
  const [tierFilter, setTierFilter] = useState<'all' | 'standard' | 'premium'>('all');
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const quick: 'all' | 'pending' | 'approved' | 'suspended' | 'featured' =
    featuredFilter === 'featured' ? 'featured' : status;
  const setQuick = (q: typeof quick) => {
    setStatus(q === 'featured' ? 'all' : q);
    setFeaturedFilter(q === 'featured' ? 'featured' : 'all');
    setVOff(0);
  };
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
          `/admin/vendors${qs({ status, featured: featuredFilter, tier: tierFilter, search: appliedSearch || undefined, limit: PAGE_SIZE, offset: vOff })}`,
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
  }, [status, featuredFilter, tierFilter, appliedSearch, vOff, cOff, rOff]);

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
  const BULK = {
    approve: {
      done: 'Approved',
      applies: (v: AdminVendorRow) => v.verification_status !== 'approved',
    },
    feature: { done: 'Featured', applies: (v: AdminVendorRow) => !v.featured },
    unfeature: { done: 'Unfeatured', applies: (v: AdminVendorRow) => v.featured },
    suspend: { done: 'Suspended', applies: (v: AdminVendorRow) => !v.compliance_restricted },
    reactivate: { done: 'Reactivated', applies: (v: AdminVendorRow) => v.compliance_restricted },
  } as const;
  /** Runs one action on every ticked vendor it applies to, e.g. Feature skips those already featured. */
  const actOnTicked = async (kind: keyof typeof BULK) => {
    const targets = tickedVendors.filter(BULK[kind].applies);
    if (targets.length === 0) {
      toast(`None of the ticked vendors can be ${BULK[kind].done.toLowerCase()}`, 'info');
      setBulkSuspend(false);
      return;
    }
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
    const skipped = tickedVendors.length - targets.length;
    toast(
      `${BULK[kind].done} ${done}${failed ? `, ${failed} could not be changed` : ''}${skipped ? `, ${skipped} skipped` : ''}`,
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
          <div className="filter-tiles" role="group" aria-label="Show vendors">
            {(
              [
                ['all', 'All vendors', analytics?.total_vendors, 'store'],
                ['pending', 'Awaiting verification', analytics?.pending_vendors, 'clock'],
                ['approved', 'Approved', analytics?.approved_vendors, 'shield-check'],
                ['suspended', 'Suspended', analytics?.suspended_vendors, 'ban'],
                ['featured', 'Featured', analytics?.featured_vendors, 'star'],
              ] as const
            ).map(([key, label, count, icon]) => (
              <button
                key={key}
                type="button"
                className={`filter-tile filter-tile-${key}`}
                aria-pressed={quick === key}
                onClick={() => setQuick(key)}
              >
                <span className="filter-tile-label">
                  <Icon name={icon} size="sm" /> {label}
                </span>
                <strong className="filter-tile-count">{count ?? '–'}</strong>
              </button>
            ))}
          </div>

          <Card>
            <Toolbar
              label="Find vendors"
              onSubmit={() => {
                setAppliedSearch(search.trim());
                setVOff(0);
              }}
            >
              <TextField
                label="Search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Trading name, business or vendor code"
                grow
              />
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
              <div className="toolbar-end actions">
                <Button type="submit" variant="secondary">
                  <Icon name="search" size="sm" /> Search
                </Button>
                {appliedSearch && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setSearch('');
                      setAppliedSearch('');
                      setVOff(0);
                    }}
                  >
                    Clear
                  </Button>
                )}
              </div>
            </Toolbar>

            <SelectionBar count={tickedVendors.length} noun="vendors" onClear={sel.clear}>
              <Button small loading={bulkBusy} onClick={() => void actOnTicked('approve')}>
                <Icon name="check" size="sm" /> Approve
              </Button>
              <Button
                small
                variant="secondary"
                loading={bulkBusy}
                onClick={() => void actOnTicked('feature')}
              >
                <Icon name="star" size="sm" /> Feature
              </Button>
              <Button
                small
                variant="secondary"
                loading={bulkBusy}
                onClick={() => void actOnTicked('unfeature')}
              >
                Unfeature
              </Button>
              <Button
                small
                variant="secondary"
                loading={bulkBusy}
                onClick={() => void actOnTicked('reactivate')}
              >
                Reactivate
              </Button>
              <Button
                small
                variant="danger"
                disabled={bulkBusy}
                onClick={() => setBulkSuspend(true)}
              >
                Suspend
              </Button>
            </SelectionBar>

            {!rows ? (
              <Skeleton />
            ) : rows.length === 0 ? (
              <EmptyState icon="store" title="No vendors match">
                {appliedSearch || quick !== 'all' || tierFilter !== 'all'
                  ? 'Try another filter or clear the search.'
                  : 'Businesses that join the Barakah Vendor Network appear here for verification.'}
              </EmptyState>
            ) : (
              <div className="table-wrap stack">
                <table className="table vendor-table">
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
                      <th>Vendor</th>
                      <th>Category</th>
                      <th>Tier</th>
                      <th className="num-col">Rating</th>
                      <th className="num-col">Products</th>
                      <th>Status</th>
                      <th className="num-col">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((v) => {
                      const st = vendorStatus(v);
                      return (
                        <tr key={v.id} className="row-link" onClick={() => setViewing(v)}>
                          <td className="check-cell" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              aria-label={`Tick ${v.trading_name}`}
                              checked={sel.has(v.id)}
                              onChange={() => sel.toggle(v.id)}
                            />
                          </td>
                          <td>
                            <div className="vendor-name">
                              <strong>{v.trading_name}</strong>
                              {v.featured && (
                                <span className="vendor-featured" title="Featured">
                                  <Icon name="star" size="sm" />
                                </span>
                              )}
                            </div>
                            <div className="small muted nowrap">
                              {v.vendor_code}
                              {v.company_name && v.company_name !== v.trading_name
                                ? ` · ${v.company_name}`
                                : ''}
                            </div>
                          </td>
                          <td>
                            {v.category}
                            {v.state && <div className="small muted">{v.state}</div>}
                          </td>
                          <td>
                            <Badge tone={v.tier === 'premium' ? 'info' : 'neutral'}>
                              {v.tier[0]!.toUpperCase() + v.tier.slice(1)}
                            </Badge>
                          </td>
                          <td className="num-col">
                            {v.review_count > 0 ? (
                              <span className="nowrap">
                                <strong>{Number(v.rating_avg || 0).toFixed(1)}</strong>
                                <span className="small muted"> / 5 · {v.review_count}</span>
                              </span>
                            ) : (
                              <span className="small muted">No reviews</span>
                            )}
                          </td>
                          <td className="num-col num">{v.product_count}</td>
                          <td>
                            <Badge tone={st.tone}>{st.label}</Badge>
                          </td>
                          <td className="num-col" onClick={(e) => e.stopPropagation()}>
                            <RowActions
                              title={v.trading_name || v.company_name}
                              sub={v.vendor_code}
                              actions={[
                                { label: 'Review', icon: 'eye', onSelect: () => setViewing(v) },
                                {
                                  label: 'Approve',
                                  icon: 'check',
                                  hidden: v.verification_status === 'approved',
                                  onSelect: () => runAction(v, 'approve'),
                                },
                                {
                                  label: v.featured ? 'Unfeature' : 'Feature',
                                  icon: 'star',
                                  onSelect: () =>
                                    runAction(v, v.featured ? 'unfeature' : 'feature'),
                                },
                                v.compliance_restricted
                                  ? {
                                      label: 'Reactivate',
                                      onSelect: () => runAction(v, 'reactivate'),
                                    }
                                  : {
                                      label: 'Suspend',
                                      danger: true,
                                      onSelect: () => {
                                        setSuspending(v);
                                        setReason('');
                                      },
                                    },
                              ]}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <Pager total={totals.v} offset={vOff} onChange={setVOff} noun="vendors" />
          </Card>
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
                        <RowActions
                          title={c.vendor_name}
                          sub={c.category}
                          actions={[
                            {
                              label: 'Investigate',
                              onSelect: () => {
                                setCompTarget(c);
                                setCompNote(c.resolution_note ?? '');
                              },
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
                        <RowActions
                          title={r.vendor_name}
                          sub={r.reviewer_name}
                          actions={[
                            {
                              label: r.status === 'published' ? 'Hide' : 'Restore',
                              danger: r.status === 'published',
                              onSelect: () => {
                                setModTarget(r);
                                setModStatus(r.status === 'published' ? 'hidden' : 'published');
                                setModReason('');
                              },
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
                  variant="danger"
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
                <Icon name="star" size="sm" />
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
        {viewing && <VendorDetailBody row={viewing} />}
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
