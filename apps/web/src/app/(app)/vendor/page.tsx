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
  TextField,
  formatNaira,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';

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
  status: string;
  created_at: string;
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
    tier: string;
    subscription_status: string;
    verification_status: string;
    published: boolean;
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
  const [busy, setBusy] = useState(false);

  // Onboarding state
  const [tradingName, setTradingName] = useState('');
  const [businessType, setBusinessType] = useState('wholesaler');
  const [category, setCategory] = useState('Office supplies');
  const [stateLoc, setStateLoc] = useState('Kano');
  const [phone, setPhone] = useState('');
  const [tier, setTier] = useState<'basic' | 'standard' | 'premium'>('standard');

  // Product modal state
  const [addOpen, setAddOpen] = useState(false);
  const [sku, setSku] = useState('');
  const [pName, setPName] = useState('');
  const [pCat, setPCat] = useState('Office supplies');
  const [pPrice, setPPrice] = useState('');
  const [pQty, setPQty] = useState('50');
  const [syncInv, setSyncInv] = useState(true);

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
      await qc.invalidateQueries({ queryKey: ['/vendor/me'] });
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
      await qc.invalidateQueries({ queryKey: ['/vendor/me'] });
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

  // Not yet enrolled -> "Become a Vendor" onboarding experience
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

  const { profile, kpis, products = [], enquiries = [] } = d;

  return (
    <>
      <PageHead
        title="My Vendor Business"
        sub={`${profile.trading_name} · ${profile.vendor_code} · ${profile.category}${profile.state ? ` · ${profile.state}` : ''}`}
        actions={
          <Button onClick={() => setAddOpen(true)}>
            <Icon name="plus" size="sm" /> Add catalogue item
          </Button>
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
          hint="Quotation requests received"
        />
        <Stat
          label="Plan & Rating"
          value={`${profile.tier.toUpperCase()} · ${(kpis?.ratingAvg ?? 0) > 0 ? `${kpis!.ratingAvg.toFixed(1)}/5` : 'New'}`}
          icon="sparkles"
          hint={`Verification: ${profile.verification_status}`}
        />
      </div>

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

      <Card>
        <div className="card-head">
          <h2>Recent Quotation Enquiries</h2>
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
                  <th>Location</th>
                  <th>Request</th>
                  <th>Status</th>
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
                    <td>{eq.delivery_location ?? '—'}</td>
                    <td>{eq.message}</td>
                    <td>
                      <Badge tone="info">{eq.status}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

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
    </>
  );
}
