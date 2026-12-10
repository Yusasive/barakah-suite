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
  MoneyField,
  PageHead,
  parseNairaToKobo,
  RowActions,
  SelectField,
  Skeleton,
  Stat,
  StatusBadge,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { VENDOR_BADGE_LABELS, type VendorTier } from '@barakah/contracts';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { invalidateApi, useApi } from '@/lib/queries';

interface VendorProduct {
  id: string;
  sku: string;
  name: string;
  category: string;
  pricing_mode: string;
  unit_price: string | null;
  available_qty: number;
  unit_label: string;
  is_service: boolean;
  sync_from_inventory: boolean;
  status: string;
}

interface VendorEnquiry {
  id: string;
  buyer_name: string;
  buyer_contact: string | null;
  quantity: number;
  delivery_location: string | null;
  message: string;
  quoted_amount: string | null;
  vendor_reply: string | null;
  status: string;
  created_at: string;
}

interface ErpItemRow {
  id: string;
  name: string;
  sku: string | null;
  unit_price: string;
  item_type: string;
  publish_to_vendor_network: boolean;
  stock_qty: number;
}

interface MyVendorResponse {
  enrolled: boolean;
  org?: { name: string; email: string | null; phone: string | null; address: string | null } | null;
  profile?: {
    id: string;
    vendor_code: string;
    trading_name: string;
    category: string;
    state: string | null;
    tier: VendorTier;
    subscription_status: string;
    verification_status: string;
    published: boolean;
    featured: boolean;
    badges: string[];
    vendor_only: boolean;
    erp_discount_applied: boolean;
    review_count?: number;
  };
  kpis?: {
    totalProducts: number;
    availableProducts: number;
    lowStockProducts: number;
    profileViews: number;
    enquiriesCount: number;
    ratingAvg: number;
    reviewCount: number;
  };
  products?: VendorProduct[];
  enquiries?: VendorEnquiry[];
  erpItems?: ErpItemRow[];
}

interface VendorSubscriptionResponse {
  hasActiveErpSubscription: boolean;
  subscription: {
    tier: VendorTier;
    status: string;
    net_price_kobo: string;
    discount_bps: number;
    current_period_end: string;
    grace_ends_at: string | null;
    auto_renew: boolean;
  } | null;
  plans: Array<{
    tier: VendorTier;
    name: string;
    maxProducts: number;
    gracePeriodDays: number;
    basePriceKobo: string;
    discountBps: number;
    netPriceKobo: string;
    erpDiscountApplied: boolean;
  }>;
}

interface VendorAnalyticsResponse {
  profileViews: number;
  enquiryTotal: number;
  respondedCount: number;
  acceptedCount: number;
  responseRatePct: number;
  conversionRatePct: number;
  ratingAvg: number;
  reviewCount: number;
  criterionAverages: {
    productQuality: number;
    deliveryTimeliness: number;
    pricingFairness: number;
    communication: number;
    orderAccuracy: number;
  };
  syncedProductCount: number;
  earnedBadges: string[];
  featured: boolean;
}

const TIERS = [
  {
    key: 'basic' as const,
    name: 'Basic',
    price: '₦2,800',
    loyalty: '₦2,240',
    desc: 'Up to 50 catalogue items · 3 images/item · Standard visibility',
  },
  {
    key: 'standard' as const,
    name: 'Standard',
    price: '₦7,000',
    loyalty: '₦5,600',
    desc: 'Up to 250 items · Bulk upload · Enhanced visibility & analytics',
  },
  {
    key: 'premium' as const,
    name: 'Premium',
    price: '₦14,000',
    loyalty: '₦11,200',
    desc: 'Up to 1,000 items · Priority & featured placement · Detailed analytics',
  },
];

export default function VendorDashboardPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useApi<MyVendorResponse>('/vendor/me');
  const subQ = useApi<VendorSubscriptionResponse>('/vendor/subscription');
  const analyticsQ = useApi<VendorAnalyticsResponse>('/vendor/analytics');

  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<
    'catalogue' | 'inventory' | 'enquiries' | 'subscription' | 'analytics'
  >('catalogue');
  // a notification links straight to the enquiries: /vendor?tab=enquiries
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'enquiries') setTab('enquiries');
  }, []);

  // Onboarding state
  const [tradingName, setTradingName] = useState('');
  const [businessType, setBusinessType] = useState('wholesaler');
  const [category, setCategory] = useState('Office supplies');
  const [stateLoc, setStateLoc] = useState('Kano');
  const [phone, setPhone] = useState('');
  const [tier, setTier] = useState<VendorTier>('standard');

  // Product modal state
  const [addOpen, setAddOpen] = useState(false);
  const [sku, setSku] = useState('');
  const [pName, setPName] = useState('');
  const [pCat, setPCat] = useState('Office supplies');
  const [pPrice, setPPrice] = useState('');
  const [pQty, setPQty] = useState('50');
  const [syncInv, setSyncInv] = useState(true);

  // Quotation response modal
  const [respondTarget, setRespondTarget] = useState<VendorEnquiry | null>(null);
  const [quoteAmount, setQuoteAmount] = useState('');
  const [quoteReply, setQuoteReply] = useState('');

  const refreshAll = async () => {
    await Promise.all([
      invalidateApi(qc, '/vendor/me'),
      invalidateApi(qc, '/vendor/subscription'),
      invalidateApi(qc, '/vendor/analytics'),
    ]);
  };

  const handleOnboard = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/vendor/onboard', {
        method: 'POST',
        body: {
          tradingName: tradingName.trim() || q.data?.org?.name || '',
          businessType,
          category,
          state: stateLoc,
          contactPhone: phone.trim() || q.data?.org?.phone || undefined,
          contactEmail: q.data?.org?.email || undefined,
          address: q.data?.org?.address || undefined,
          tier,
        },
      });
      await refreshAll();
      toast('Vendor profile activated on your existing organisation', 'success');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handleAddProduct = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const kobo = pPrice.trim() ? Math.round(Number(pPrice) * 100) : null;
      await api('/vendor/products', {
        method: 'POST',
        body: {
          sku,
          name: pName,
          category: pCat,
          pricingMode: kobo !== null ? 'fixed' : 'quote',
          unitPrice: kobo,
          availableQty: Number(pQty) || 0,
          syncFromInventory: syncInv,
          status: 'published',
        },
      });
      await refreshAll();
      toast('Product saved to your vendor catalogue', 'success');
      setAddOpen(false);
      setSku('');
      setPName('');
      setPPrice('');
      setPQty('50');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const toggleInventoryPublish = async (item: ErpItemRow) => {
    setBusy(true);
    try {
      await api('/vendor/inventory-sync', {
        method: 'POST',
        body: { itemId: item.id, publishToVendorNetwork: !item.publish_to_vendor_network },
      });
      await refreshAll();
      toast(
        item.publish_to_vendor_network
          ? `${item.name} unpublished from Vendor Network`
          : `${item.name} synced to Vendor Network`,
        'success',
      );
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const updateEnquiryStatus = async (eq: VendorEnquiry, status: 'viewed' | 'closed') => {
    setBusy(true);
    try {
      await api(`/vendor/enquiries/${eq.id}`, {
        method: 'PATCH',
        body: { status },
      });
      await refreshAll();
      toast(`Quotation marked ${status}`, 'success');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const sendQuotationResponse = async (e: FormEvent) => {
    e.preventDefault();
    if (!respondTarget) return;
    const kobo = quoteAmount.trim() ? parseNairaToKobo(quoteAmount) : null;
    if (quoteAmount.trim() && (kobo === null || kobo <= 0n)) {
      toast('Enter a valid quotation amount.', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api(`/vendor/enquiries/${respondTarget.id}`, {
        method: 'PATCH',
        body: {
          status: 'responded',
          quotedAmountKobo: kobo ? kobo.toString() : undefined,
          reply: quoteReply.trim() || undefined,
        },
      });
      await refreshAll();
      toast('Quotation response sent to buyer', 'success');
      setRespondTarget(null);
      setQuoteAmount('');
      setQuoteReply('');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const activateTier = async (selectedTier: VendorTier) => {
    setBusy(true);
    try {
      await api('/vendor/subscription/activate', {
        method: 'POST',
        body: { tier: selectedTier, autoRenew: true },
      });
      await refreshAll();
      toast(`Vendor subscription updated to ${selectedTier.toUpperCase()}`, 'success');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const upgradeToErp = async () => {
    setBusy(true);
    try {
      await api('/vendor/upgrade-to-erp', { method: 'POST' });
      await refreshAll();
      toast('Upgraded to full Barakah ERP with vendor history preserved', 'success');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  if (q.isLoading) {
    return (
      <>
        <PageHead title="My Vendor Business" sub="Barakah Vendor Network" />
        <div className="stats">
          <Card>
            <Skeleton />
          </Card>
          <Card>
            <Skeleton />
          </Card>
          <Card>
            <Skeleton />
          </Card>
        </div>
      </>
    );
  }

  const d = q.data;

  if (!d?.enrolled || !d.profile) {
    return (
      <>
        <PageHead
          title="Become a Vendor"
          sub="Join the Barakah Vendor Network using your existing organisation, login, and approved KYC — no duplicate records."
        />
        <Alert tone="info">
          <strong>One organisation, two subscriptions:</strong> Your ERP Accounting &amp; Inventory
          stay independent. Only items you explicitly publish appear in the Vendor Database —
          private purchase costs and margins are never exposed.
        </Alert>

        <Card>
          <div className="card-head">
            <h2>Select your Vendor tier (20% ERP loyalty discount included)</h2>
          </div>
          <div className="plans">
            {TIERS.map((t) => (
              <button
                key={t.key}
                type="button"
                className={`card plan${tier === t.key ? ' featured' : ''}`}
                style={{ textAlign: 'start', cursor: 'pointer' }}
                onClick={() => setTier(t.key)}
              >
                <div
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                >
                  <h3>{t.name}</h3>
                  {tier === t.key && <Badge tone="success">Selected</Badge>}
                </div>
                <div className="price">
                  {t.loyalty} <small>/mo (ERP loyalty)</small>
                </div>
                <p className="small muted">Standard price: {t.price}/mo</p>
                <p className="small">{t.desc}</p>
              </button>
            ))}
          </div>
        </Card>

        <Card>
          <div className="card-head">
            <h2>Vendor profile details</h2>
          </div>
          <form onSubmit={handleOnboard} className="form-grid">
            <TextField
              label="Trading / Store name"
              name="tradingName"
              required
              value={tradingName || d?.org?.name || ''}
              onChange={(e) => setTradingName(e.target.value)}
            />
            <SelectField
              label="Business type"
              name="businessType"
              value={businessType}
              onChange={(e) => setBusinessType(e.target.value)}
            >
              <option value="manufacturer">Manufacturer</option>
              <option value="wholesaler">Wholesaler</option>
              <option value="distributor">Distributor</option>
              <option value="retailer">Retailer</option>
              <option value="service_provider">Service Provider</option>
            </SelectField>
            <TextField
              label="Primary category"
              name="category"
              required
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="e.g. Office supplies, Building materials, Agro commodities"
            />
            <TextField
              label="State / Location"
              name="state"
              value={stateLoc}
              onChange={(e) => setStateLoc(e.target.value)}
            />
            <TextField
              label="Contact / WhatsApp phone"
              name="phone"
              value={phone || d?.org?.phone || ''}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+234 800 000 0000"
            />
            <div className="full actions" style={{ justifyContent: 'flex-end' }}>
              <Button type="submit" variant="accent" loading={busy}>
                <Icon name="store" size="sm" /> Activate Vendor Business
              </Button>
            </div>
          </form>
        </Card>
      </>
    );
  }

  const { profile, kpis, products = [], enquiries = [], erpItems = [] } = d;
  const subData = subQ.data;
  const an = analyticsQ.data;

  return (
    <>
      <PageHead
        title="My Vendor Business"
        sub={`${profile.trading_name} · ${profile.vendor_code} · ${profile.category}${profile.state ? ` · ${profile.state}` : ''}`}
        actions={
          <div className="actions">
            {profile.vendor_only && (
              <Button variant="secondary" loading={busy} onClick={upgradeToErp}>
                Upgrade to Full ERP
              </Button>
            )}
            <Button onClick={() => setAddOpen(true)}>
              <Icon name="plus" size="sm" /> Add catalogue item
            </Button>
          </div>
        }
      />

      {profile.verification_status !== 'approved' && (
        <Alert tone="warning">
          Your vendor profile is currently <strong>{profile.verification_status}</strong>. Complete
          your mandatory KYC under{' '}
          <Link href="/settings/kyc">
            <strong>Organization → KYC &amp; Verification</strong>
          </Link>{' '}
          so your published catalogue becomes visible in the Barakah Vendor Database.
        </Alert>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBlockEnd: 12 }}>
        {profile.featured && <Badge tone="warning">Featured Vendor (Promoted)</Badge>}
        {(profile.badges ?? []).map((b) => (
          <Badge key={b} tone="success">
            {VENDOR_BADGE_LABELS[b] ?? b}
          </Badge>
        ))}
      </div>

      <div className="stats">
        <Stat
          label="Catalogue Products"
          value={String(kpis?.totalProducts ?? 0)}
          icon="package"
          hint={`${kpis?.availableProducts ?? 0} available · ${kpis?.lowStockProducts ?? 0} low stock`}
        />
        <Stat
          label="Profile Views"
          value={String(kpis?.profileViews ?? 0)}
          icon="eye"
          hint="Search impressions & profile visits"
        />
        <Stat
          label="Buyer Enquiries"
          value={String(kpis?.enquiriesCount ?? 0)}
          icon="inbox"
          hint={an ? `${an.responseRatePct}% response rate` : 'Quotation requests received'}
        />
        <Stat
          label="Plan & Rating"
          value={`${profile.tier.toUpperCase()} · ${(kpis?.ratingAvg ?? 0) > 0 ? `${kpis!.ratingAvg.toFixed(1)}/5` : 'New'}`}
          icon="sparkles"
          hint={`Status: ${profile.subscription_status} · ${profile.review_count ?? kpis?.reviewCount ?? 0} reviews`}
        />
      </div>

      <div className="segmented" style={{ marginBlockEnd: 16 }}>
        {(
          [
            ['catalogue', `Catalogue (${products.length})`],
            ['inventory', `ERP Stock Sync (${erpItems.length})`],
            ['enquiries', `Quotations (${enquiries.length})`],
            ['subscription', 'Vendor Subscription'],
            ['analytics', 'Analytics & Badges'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'catalogue' && (
        <Card>
          <div className="card-head">
            <div>
              <h2>Published Catalogue</h2>
              <p className="small muted">
                Zero-stock physical items automatically hide from public discovery and restore when
                replenished.
              </p>
            </div>
          </div>
          {products.length === 0 ? (
            <EmptyState
              icon="package"
              title="No catalogue items yet"
              action={<Button onClick={() => setAddOpen(true)}>Add first item</Button>}
            >
              Add products or services to publish on the Barakah Vendor Network.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Product / SKU</th>
                    <th>Category</th>
                    <th className="num-col">Listing price</th>
                    <th className="num-col">Available</th>
                    <th>Stock source</th>
                    <th>Visibility</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.name}</strong>
                        <div className="small muted">{p.sku}</div>
                      </td>
                      <td>{p.category}</td>
                      <td className="num-col money">
                        {p.unit_price ? formatNaira(p.unit_price) : 'Request quote'}
                      </td>
                      <td className="num-col num">
                        {p.is_service ? 'Service' : `${p.available_qty} ${p.unit_label}`}
                      </td>
                      <td>
                        <Badge tone={p.sync_from_inventory ? 'info' : 'neutral'}>
                          {p.sync_from_inventory ? 'ERP Inventory' : 'Manual'}
                        </Badge>
                      </td>
                      <td>
                        <Badge
                          tone={
                            p.status === 'published' && (p.is_service || p.available_qty > 0)
                              ? p.available_qty > 0 && p.available_qty <= 10
                                ? 'warning'
                                : 'success'
                              : 'neutral'
                          }
                        >
                          {p.status === 'published' &&
                          !p.is_service &&
                          p.available_qty <= 10 &&
                          p.available_qty > 0
                            ? 'Low stock'
                            : p.status}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'inventory' && (
        <Card>
          <div className="card-head">
            <div>
              <h2>ERP Inventory Auto-Sync (publishToVendorNetwork)</h2>
              <p className="small muted">
                Synced items mirror aggregate stock and selling price only — purchase costs and
                margins are never exposed.
              </p>
            </div>
          </div>
          {erpItems.length === 0 ? (
            <EmptyState icon="package" title="No ERP inventory items">
              Create stock or service items in Inventory to sync them automatically.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>Type</th>
                    <th className="num-col">Selling price</th>
                    <th className="num-col">On hand</th>
                    <th>Sync status</th>
                    <th className="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {erpItems.map((it) => (
                    <tr key={it.id}>
                      <td>
                        <strong>{it.name}</strong>
                        <div className="small muted">{it.sku ?? 'No SKU'}</div>
                      </td>
                      <td>{it.item_type}</td>
                      <td className="num-col money">{formatNaira(it.unit_price)}</td>
                      <td className="num-col num">
                        {it.item_type === 'service' ? 'Service' : it.stock_qty}
                      </td>
                      <td>
                        <Badge tone={it.publish_to_vendor_network ? 'success' : 'neutral'}>
                          {it.publish_to_vendor_network ? 'Published & synced' : 'Private'}
                        </Badge>
                      </td>
                      <td className="num-col">
                        <RowActions
                          title={it.name}
                          sub={it.sku ?? undefined}
                          actions={[
                            {
                              label: it.publish_to_vendor_network ? 'Unpublish' : 'Sync to Vendor',
                              danger: it.publish_to_vendor_network,
                              onSelect: () => toggleInventoryPublish(it),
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

      {tab === 'enquiries' && (
        <Card>
          <div className="card-head">
            <h2>Incoming Quotation Requests</h2>
          </div>
          {enquiries.length === 0 ? (
            <p className="small muted">No quotation requests received yet.</p>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Buyer</th>
                    <th className="num-col">Qty</th>
                    <th>Request</th>
                    <th className="num-col">Quote</th>
                    <th>Status</th>
                    <th className="num-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {enquiries.map((eq) => (
                    <tr key={eq.id}>
                      <td>
                        <strong>{eq.buyer_name}</strong>
                        {eq.buyer_contact && <div className="small muted">{eq.buyer_contact}</div>}
                      </td>
                      <td className="num-col num">{eq.quantity}</td>
                      <td>
                        <div>{eq.message}</div>
                        {eq.vendor_reply && (
                          <div className="small muted">Reply: {eq.vendor_reply}</div>
                        )}
                      </td>
                      <td className="num-col money">
                        {eq.quoted_amount ? formatNaira(eq.quoted_amount) : '—'}
                      </td>
                      <td>
                        <StatusBadge status={eq.status} />
                      </td>
                      <td className="num-col">
                        <RowActions
                          title={eq.buyer_name}
                          actions={[
                            {
                              label: 'Mark viewed',
                              hidden: eq.status !== 'new',
                              onSelect: () => updateEnquiryStatus(eq, 'viewed'),
                            },
                            {
                              label: 'Respond',
                              hidden: !(
                                eq.status === 'new' ||
                                eq.status === 'viewed' ||
                                eq.status === 'responded'
                              ),
                              onSelect: () => {
                                setRespondTarget(eq);
                                setQuoteAmount('');
                                setQuoteReply(eq.vendor_reply ?? '');
                              },
                            },
                            {
                              label: 'Close',
                              danger: true,
                              hidden: eq.status === 'closed',
                              onSelect: () => updateEnquiryStatus(eq, 'closed'),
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

      {tab === 'subscription' && subData && (
        <Card>
          <div className="card-head">
            <div>
              <h2>Independent Vendor Subscription</h2>
              <p className="small muted">
                {subData.hasActiveErpSubscription
                  ? 'Active ERP subscription detected — 20% ERP loyalty discount applied automatically.'
                  : 'Standard Vendor Network rates (subscribe to Barakah ERP to unlock 20% loyalty discount).'}
              </p>
            </div>
            {subData.subscription && (
              <Badge tone={subData.subscription.status === 'active' ? 'success' : 'warning'}>
                {subData.subscription.tier.toUpperCase()} · {subData.subscription.status}
              </Badge>
            )}
          </div>
          <div className="plans">
            {subData.plans.map((pl) => {
              const current = subData.subscription?.tier === pl.tier;
              return (
                <div key={pl.tier} className={`card plan${current ? ' featured' : ''}`}>
                  <div className="card-head" style={{ margin: 0 }}>
                    <h3>{pl.name}</h3>
                    {current && <Badge tone="success">Current</Badge>}
                  </div>
                  <div className="price">
                    {formatNaira(pl.netPriceKobo)} <small>/ month</small>
                  </div>
                  {pl.erpDiscountApplied && (
                    <p className="small muted">
                      Standard: {formatNaira(pl.basePriceKobo)} (20% ERP discount)
                    </p>
                  )}
                  <p className="small muted">
                    Up to {pl.maxProducts} items · {pl.gracePeriodDays}-day grace period
                  </p>
                  <Button
                    small
                    variant={current ? 'secondary' : 'primary'}
                    loading={busy}
                    onClick={() => activateTier(pl.tier)}
                  >
                    {current ? 'Renew period' : `Switch to ${pl.name}`}
                  </Button>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {tab === 'analytics' && an && (
        <Card>
          <div className="card-head">
            <div>
              <h2>Vendor Intelligence &amp; Credibility Breakdown</h2>
              <p className="small muted">
                Earned badges reflect verified KYC, responsiveness, stock sync, and buyer reviews.
              </p>
            </div>
          </div>
          <div className="stats">
            <Stat
              label="Response Rate"
              value={`${an.responseRatePct}%`}
              icon="check"
              hint={`${an.respondedCount} of ${an.enquiryTotal} enquiries answered`}
            />
            <Stat
              label="Quote Acceptance"
              value={`${an.conversionRatePct}%`}
              icon="hand-coins"
              hint={`${an.acceptedCount} accepted / closed`}
            />
            <Stat
              label="ERP Synced Items"
              value={String(an.syncedProductCount)}
              icon="package"
              hint="Auto-updated from Inventory"
            />
          </div>
          <div className="kv" style={{ marginBlockStart: 16, gap: '8px 20px' }}>
            <dt>Product Quality</dt>
            <dd className="num">{an.criterionAverages.productQuality.toFixed(2)} / 5</dd>
            <dt>Delivery Timeliness</dt>
            <dd className="num">{an.criterionAverages.deliveryTimeliness.toFixed(2)} / 5</dd>
            <dt>Pricing Fairness</dt>
            <dd className="num">{an.criterionAverages.pricingFairness.toFixed(2)} / 5</dd>
            <dt>Communication</dt>
            <dd className="num">{an.criterionAverages.communication.toFixed(2)} / 5</dd>
            <dt>Order Accuracy</dt>
            <dd className="num">{an.criterionAverages.orderAccuracy.toFixed(2)} / 5</dd>
          </div>
        </Card>
      )}

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add catalogue product">
        <form onSubmit={handleAddProduct} style={{ display: 'grid', gap: 14 }}>
          <TextField
            label="SKU"
            name="sku"
            required
            value={sku}
            onChange={(e) => setSku(e.target.value)}
            placeholder="e.g. PAP-001"
          />
          <TextField
            label="Product name"
            name="name"
            required
            value={pName}
            onChange={(e) => setPName(e.target.value)}
            placeholder="e.g. A4 Printing Paper (Box)"
          />
          <TextField
            label="Category"
            name="category"
            required
            value={pCat}
            onChange={(e) => setPCat(e.target.value)}
          />
          <TextField
            label="Listing price (NGN — leave blank for Request Quote)"
            name="price"
            type="number"
            value={pPrice}
            onChange={(e) => setPPrice(e.target.value)}
          />
          <TextField
            label="Available quantity"
            name="qty"
            type="number"
            required
            value={pQty}
            onChange={(e) => setPQty(e.target.value)}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={syncInv}
              onChange={(e) => setSyncInv(e.target.checked)}
            />
            <span>Sync availability with ERP Inventory</span>
          </label>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Publish item
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(respondTarget)}
        onClose={() => setRespondTarget(null)}
        title={`Respond to ${respondTarget?.buyer_name ?? ''}`}
      >
        <form onSubmit={sendQuotationResponse} style={{ display: 'grid', gap: 14 }}>
          <MoneyField
            label="Quoted total price (optional)"
            value={quoteAmount}
            onChange={(e) => setQuoteAmount(e.target.value)}
          />
          <TextAreaField
            label="Response & delivery terms"
            required
            rows={3}
            value={quoteReply}
            onChange={(e) => setQuoteReply(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setRespondTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Send quotation
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
