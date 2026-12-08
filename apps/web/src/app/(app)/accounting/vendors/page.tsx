'use client';

import {
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Icon,
  Modal,
  PageHead,
  SelectField,
  Skeleton,
  StatusBadge,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import {
  VENDOR_BADGE_LABELS,
  VENDOR_COMPLAINT_CATEGORIES,
  type VendorComplaintCategory,
  type VendorReviewSource,
  type VendorSortOption,
} from '@barakah/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { ExportRows } from '@/components/list-export';

interface DirectoryVendor {
  id: string;
  vendor_code: string;
  trading_name: string;
  business_type: string;
  category: string;
  description: string | null;
  contact_phone: string | null;
  whatsapp_phone: string | null;
  contact_email: string | null;
  state: string | null;
  tier: string;
  featured: boolean;
  badges?: string[];
  rating_avg: string;
  review_count: number;
  available_product_count: number;
  already_supplier: boolean;
}

interface CatalogueProduct {
  id: string;
  sku: string;
  name: string;
  category: string;
  description: string | null;
  pricingMode: 'fixed' | 'range' | 'quote';
  unitPrice: string | null;
  priceMax: string | null;
  minOrderQty: number;
  unitLabel: string;
  availableQty: number;
  isService: boolean;
}

const priceText = (p: CatalogueProduct) =>
  p.pricingMode === 'quote' || p.unitPrice === null
    ? 'Price on request'
    : p.pricingMode === 'range' && p.priceMax
      ? `${formatNaira(p.unitPrice)} – ${formatNaira(p.priceMax)}`
      : formatNaira(p.unitPrice);

interface OutgoingEnquiry {
  id: string;
  vendor_id: string;
  vendor_name: string;
  quantity: number;
  delivery_location: string | null;
  message: string;
  quoted_amount: string | null;
  vendor_reply: string | null;
  status: string;
  created_at: string;
}

export default function VendorDatabasePage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'directory' | 'quotations'>('directory');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [stateLoc, setStateLoc] = useState('');
  const [minRating, setMinRating] = useState('');
  const [sort, setSort] = useState<VendorSortOption>('recommended');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Quotation request modal
  const [quoteVendor, setQuoteVendor] = useState<DirectoryVendor | null>(null);
  // a product picked from the catalogue: the quotation request is about it
  const [quoteProduct, setQuoteProduct] = useState<CatalogueProduct | null>(null);
  const [catalogueVendor, setCatalogueVendor] = useState<DirectoryVendor | null>(null);
  const [catalogueSearch, setCatalogueSearch] = useState('');
  const catalogue = useApi<{ products: CatalogueProduct[] }>(
    `/vendor/directory/${catalogueVendor?.id ?? 'none'}/catalogue`,
    undefined,
    { enabled: Boolean(catalogueVendor) },
  );
  const openCatalogue = (v: DirectoryVendor) => {
    setCatalogueSearch('');
    setCatalogueVendor(v);
  };
  const quoteFor = (v: DirectoryVendor, p: CatalogueProduct) => {
    setCatalogueVendor(null);
    setQuoteProduct(p);
    setQty(String(Math.max(p.minOrderQty, 1)));
    setMessage(`${p.name} (${p.sku}): please quote for the quantity above.`);
    setQuoteVendor(v);
  };
  const [qty, setQty] = useState('10');
  const [location, setLocation] = useState('');
  const [message, setMessage] = useState('');

  // Verified review modal
  const [reviewTarget, setReviewTarget] = useState<{
    vendorId: string;
    vendorName: string;
    sourceType?: VendorReviewSource;
    sourceId?: string;
  } | null>(null);
  const [revSourceType, setRevSourceType] = useState<VendorReviewSource>('quotation');
  const [revSourceId, setRevSourceId] = useState('');
  const [revQuality, setRevQuality] = useState('5');
  const [revDelivery, setRevDelivery] = useState('5');
  const [revPricing, setRevPricing] = useState('5');
  const [revComm, setRevComm] = useState('5');
  const [revAccuracy, setRevAccuracy] = useState('5');
  const [revComment, setRevComment] = useState('');

  // Complaint modal
  const [complaintVendor, setComplaintVendor] = useState<DirectoryVendor | null>(null);
  const [compCategory, setCompCategory] = useState<VendorComplaintCategory>('non_delivery');
  const [compDesc, setCompDesc] = useState('');
  const [compRef, setCompRef] = useState('');

  const q = useApi<{ vendors: DirectoryVendor[] }>('/vendor/directory', {
    q: search || undefined,
    category: category || undefined,
    state: stateLoc || undefined,
    minRating: minRating || undefined,
    sort,
  });
  const enqQ = useApi<{ outgoing: OutgoingEnquiry[] }>('/vendor/enquiries');

  const addSupplier = async (v: DirectoryVendor) => {
    setBusyId(v.id);
    try {
      const res = await api<{ alreadyLinked: boolean }>(`/vendor/directory/${v.id}/add-supplier`, {
        method: 'POST',
      });
      await qc.invalidateQueries({ queryKey: ['/vendor/directory'] });
      toast(
        res.alreadyLinked
          ? `${v.trading_name} is already in your Suppliers list`
          : `${v.trading_name} added to your Suppliers list`,
        'success',
      );
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const sendEnquiry = async (e: FormEvent) => {
    e.preventDefault();
    if (!quoteVendor) return;
    setBusyId(quoteVendor.id);
    try {
      await api(`/vendor/directory/${quoteVendor.id}/enquiries`, {
        method: 'POST',
        body: {
          quantity: Number(qty) || 1,
          deliveryLocation: location.trim() || undefined,
          ...(quoteProduct ? { productId: quoteProduct.id } : {}),
          message,
        },
      });
      await qc.invalidateQueries({ queryKey: ['/vendor/enquiries'] });
      toast(`Quotation request sent to ${quoteVendor.trading_name}`, 'success');
      setQuoteVendor(null);
      setQuoteProduct(null);
      setMessage('');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const updateOutgoing = async (
    eq: OutgoingEnquiry,
    status: 'accepted' | 'declined' | 'closed',
  ) => {
    setBusyId(eq.id);
    try {
      await api(`/vendor/enquiries/${eq.id}`, {
        method: 'PATCH',
        body: { status },
      });
      await qc.invalidateQueries({ queryKey: ['/vendor/enquiries'] });
      toast(`Quotation ${status}`, 'success');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const submitReview = async (e: FormEvent) => {
    e.preventDefault();
    if (!reviewTarget) return;
    setBusyId(reviewTarget.vendorId);
    try {
      await api(`/vendor/directory/${reviewTarget.vendorId}/reviews`, {
        method: 'POST',
        body: {
          sourceType: reviewTarget.sourceType ?? revSourceType,
          sourceId: reviewTarget.sourceId ?? revSourceId.trim(),
          productQuality: Number(revQuality),
          deliveryTimeliness: Number(revDelivery),
          pricingFairness: Number(revPricing),
          communication: Number(revComm),
          orderAccuracy: Number(revAccuracy),
          comment: revComment,
        },
      });
      await qc.invalidateQueries({ queryKey: ['/vendor/directory'] });
      toast(`Verified review published for ${reviewTarget.vendorName}`, 'success');
      setReviewTarget(null);
      setRevComment('');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const submitComplaint = async (e: FormEvent) => {
    e.preventDefault();
    if (!complaintVendor) return;
    setBusyId(complaintVendor.id);
    try {
      await api(`/vendor/directory/${complaintVendor.id}/complaints`, {
        method: 'POST',
        body: {
          category: compCategory,
          description: compDesc,
          evidenceReference: compRef.trim() || undefined,
        },
      });
      toast('Complaint submitted to platform governance team', 'info');
      setComplaintVendor(null);
      setCompDesc('');
      setCompRef('');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const vendors = q.data?.vendors ?? [];
  const outgoing = enqQ.data?.outgoing ?? [];

  return (
    <>
      <PageHead
        title="Vendor Database"
        sub="Discover verified B2B suppliers across the Barakah Vendor Network, request quotations, and add trusted vendors directly to your Suppliers list."
        actions={
          <div className="actions">
            <ExportRows
              fileName="vendor-directory"
              rows={vendors}
              columns={[
                { title: 'Vendor', value: (r) => r.trading_name },
                { title: 'Code', value: (r) => r.vendor_code },
                { title: 'Category', value: (r) => r.category },
                { title: 'State', value: (r) => r.state },
                { title: 'Products', value: (r) => r.available_product_count },
                { title: 'Rating', value: (r) => Number(r.rating_avg) || '' },
                { title: 'Reviews', value: (r) => r.review_count },
                { title: 'Phone', value: (r) => r.contact_phone },
                { title: 'E-mail', value: (r) => r.contact_email },
                { title: 'In my suppliers', value: (r) => (r.already_supplier ? 'Yes' : 'No') },
              ]}
            />
            <div className="segmented">
              <button
                type="button"
                aria-pressed={tab === 'directory'}
                onClick={() => setTab('directory')}
              >
                Vendor Directory
              </button>
              <button
                type="button"
                aria-pressed={tab === 'quotations'}
                onClick={() => setTab('quotations')}
              >
                My Quotations ({outgoing.length})
              </button>
            </div>
          </div>
        }
      />

      {tab === 'directory' && (
        <>
          <Card>
            <div className="toolbar">
              <div className="field grow">
                <label htmlFor="vd-search">Search vendors or products</label>
                <input
                  id="vd-search"
                  className="input"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by company, product, or category..."
                />
              </div>
              <div className="field">
                <label htmlFor="vd-cat">Category</label>
                <input
                  id="vd-cat"
                  className="input"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="e.g. Office supplies"
                />
              </div>
              <div className="field">
                <label htmlFor="vd-state">Location / State</label>
                <input
                  id="vd-state"
                  className="input"
                  value={stateLoc}
                  onChange={(e) => setStateLoc(e.target.value)}
                  placeholder="e.g. Kano, Lagos"
                />
              </div>
              <SelectField
                label="Minimum rating"
                name="minRating"
                value={minRating}
                onChange={(e) => setMinRating(e.target.value)}
              >
                <option value="">Any rating</option>
                <option value="4">4 stars &amp; up</option>
                <option value="3">3 stars &amp; up</option>
              </SelectField>
              <SelectField
                label="Sort by"
                name="sort"
                value={sort}
                onChange={(e) => setSort(e.target.value as VendorSortOption)}
              >
                <option value="recommended">Recommended</option>
                <option value="rating_desc">Highest rated</option>
                <option value="price_asc">Lowest price</option>
                <option value="price_desc">Highest price</option>
                <option value="name_asc">Name (A-Z)</option>
                <option value="newest">Newest</option>
              </SelectField>
            </div>
          </Card>

          {q.isLoading ? (
            <div className="cols-2">
              <Card>
                <Skeleton />
              </Card>
              <Card>
                <Skeleton />
              </Card>
            </div>
          ) : vendors.length === 0 ? (
            <Card>
              <EmptyState icon="store" title="No matching verified vendors">
                Only approved, subscribed vendors with available published stock appear in the
                Vendor Database.
              </EmptyState>
            </Card>
          ) : (
            <div className="cols-2">
              {vendors.map((v) => (
                <Card key={v.id} className="lift">
                  <div className="card-head" style={{ alignItems: 'flex-start' }}>
                    <div>
                      <div
                        style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
                      >
                        <h3>{v.trading_name}</h3>
                        <Badge tone="success">Verified</Badge>
                        {v.featured && <Badge tone="warning">Featured Vendor</Badge>}
                        {(v.badges ?? [])
                          .filter((b) => b !== 'verified_kyc')
                          .map((b) => (
                            <Badge key={b} tone="info">
                              {VENDOR_BADGE_LABELS[b] ?? b}
                            </Badge>
                          ))}
                      </div>
                      <p className="small muted" style={{ marginBlockStart: 4 }}>
                        {v.category} · {v.state ?? 'Nigeria'} · {v.available_product_count}{' '}
                        available product
                        {v.available_product_count === 1 ? '' : 's'}
                      </p>
                    </div>
                    <Badge tone="neutral">
                      {Number(v.rating_avg) > 0
                        ? `${Number(v.rating_avg).toFixed(1)} / 5 (${v.review_count})`
                        : 'Not yet rated'}
                    </Badge>
                  </div>
                  {v.description && (
                    <p className="small muted" style={{ marginBlockEnd: 14 }}>
                      {v.description}
                    </p>
                  )}
                  <div
                    className="small muted"
                    style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginBlockEnd: 16 }}
                  >
                    {v.contact_phone && <span>Tel: {v.contact_phone}</span>}
                    {v.contact_email && <span>{v.contact_email}</span>}
                  </div>
                  <div className="actions">
                    <Button
                      small
                      variant={v.already_supplier ? 'secondary' : 'primary'}
                      disabled={v.already_supplier}
                      loading={busyId === v.id}
                      onClick={() => addSupplier(v)}
                    >
                      <Icon name={v.already_supplier ? 'check' : 'plus'} size="sm" />
                      {v.already_supplier ? 'In Suppliers' : 'Add to Suppliers'}
                    </Button>
                    <Button small variant="secondary" onClick={() => openCatalogue(v)}>
                      View catalogue
                    </Button>
                    <Button
                      small
                      variant="secondary"
                      onClick={() => {
                        setQuoteProduct(null);
                        setQuoteVendor(v);
                      }}
                    >
                      Request Quotation
                    </Button>
                    <Button small variant="secondary" onClick={() => setComplaintVendor(v)}>
                      Report
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </>
      )}

      {tab === 'quotations' && (
        <Card>
          <div className="card-head">
            <h2>My Outgoing Quotation Requests</h2>
          </div>
          {outgoing.length === 0 ? (
            <EmptyState icon="inbox" title="No outgoing quotation requests">
              Request a quotation from any verified supplier in the Vendor Directory.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Vendor</th>
                    <th className="num-col">Qty</th>
                    <th>Requirements &amp; Reply</th>
                    <th className="num-col">Quote</th>
                    <th>Status</th>
                    <th className="num-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {outgoing.map((eq) => (
                    <tr key={eq.id}>
                      <td>
                        <strong>{eq.vendor_name}</strong>
                      </td>
                      <td className="num-col num">{eq.quantity}</td>
                      <td>
                        <div>{eq.message}</div>
                        {eq.vendor_reply && (
                          <div className="small muted">Vendor reply: {eq.vendor_reply}</div>
                        )}
                      </td>
                      <td className="num-col money">
                        {eq.quoted_amount ? formatNaira(eq.quoted_amount) : '—'}
                      </td>
                      <td>
                        <StatusBadge status={eq.status} />
                      </td>
                      <td className="num-col">
                        <div className="actions" style={{ justifyContent: 'flex-end' }}>
                          {eq.status === 'responded' && (
                            <>
                              <Button
                                small
                                loading={busyId === eq.id}
                                onClick={() => updateOutgoing(eq, 'accepted')}
                              >
                                Accept
                              </Button>
                              <Button
                                small
                                variant="secondary"
                                loading={busyId === eq.id}
                                onClick={() => updateOutgoing(eq, 'declined')}
                              >
                                Decline
                              </Button>
                            </>
                          )}
                          {(eq.status === 'accepted' || eq.status === 'closed') && (
                            <Button
                              small
                              variant="secondary"
                              onClick={() =>
                                setReviewTarget({
                                  vendorId: eq.vendor_id,
                                  vendorName: eq.vendor_name,
                                  sourceType: 'quotation',
                                  sourceId: eq.id,
                                })
                              }
                            >
                              Write Review
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <Modal
        open={Boolean(catalogueVendor)}
        onClose={() => setCatalogueVendor(null)}
        title={catalogueVendor ? `${catalogueVendor.trading_name}: catalogue` : 'Catalogue'}
        wide
      >
        <div style={{ display: 'grid', gap: 14 }}>
          <TextField
            label="Search this catalogue"
            value={catalogueSearch}
            onChange={(e) => setCatalogueSearch(e.target.value)}
            placeholder="Product name, code or category"
          />
          {catalogue.isPending ? (
            <Skeleton lines={4} />
          ) : catalogue.isError ? (
            <p className="muted small">{catalogue.error.message}</p>
          ) : (
            (() => {
              const term = catalogueSearch.trim().toLowerCase();
              const shown = catalogue.data.products.filter(
                (p) =>
                  !term || [p.name, p.sku, p.category].some((x) => x.toLowerCase().includes(term)),
              );
              if (shown.length === 0)
                return (
                  <p className="muted small">
                    {term ? 'No product matches.' : 'This vendor has no products listed yet.'}
                  </p>
                );
              return (
                <div
                  className="table-wrap"
                  tabIndex={0}
                  role="region"
                  aria-label="Vendor catalogue"
                >
                  <table className="table">
                    <caption className="visually-hidden">Vendor catalogue</caption>
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th>Category</th>
                        <th className="num-col">Price</th>
                        <th>Availability</th>
                        <th>
                          <span className="visually-hidden">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <strong>{p.name}</strong>
                            <span className="cell-sub muted small">
                              {p.sku}
                              {p.description ? ` · ${p.description}` : ''}
                            </span>
                          </td>
                          <td>{p.category}</td>
                          <td className="num-col">
                            {priceText(p)}
                            {p.pricingMode !== 'quote' && p.unitPrice !== null && (
                              <span className="cell-sub muted small">per {p.unitLabel}</span>
                            )}
                          </td>
                          <td>
                            {p.isService
                              ? 'Service'
                              : p.availableQty > 0
                                ? `${p.availableQty} ${p.unitLabel} in stock`
                                : 'Out of stock'}
                            {p.minOrderQty > 1 && (
                              <span className="cell-sub muted small">
                                Minimum order {p.minOrderQty}
                              </span>
                            )}
                          </td>
                          <td className="row-actions">
                            <Button
                              small
                              variant="secondary"
                              onClick={() => catalogueVendor && quoteFor(catalogueVendor, p)}
                            >
                              Request quote
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })()
          )}
        </div>
      </Modal>

      <Modal
        open={Boolean(quoteVendor)}
        onClose={() => {
          setQuoteVendor(null);
          setQuoteProduct(null);
        }}
        title={
          quoteVendor
            ? `Request quotation — ${quoteVendor.trading_name}${quoteProduct ? `: ${quoteProduct.name}` : ''}`
            : 'Request quotation'
        }
      >
        <form onSubmit={sendEnquiry} style={{ display: 'grid', gap: 14 }}>
          <TextField
            label="Quantity"
            name="qty"
            type="number"
            required
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
          <TextField
            label="Delivery location"
            name="location"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="e.g. Kano Municipal"
          />
          <div className="field">
            <label htmlFor="quote-msg">Product &amp; delivery requirements</label>
            <textarea
              id="quote-msg"
              className="textarea"
              required
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Specify item names, quantities, expected delivery date, or terms..."
            />
          </div>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setQuoteVendor(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === quoteVendor?.id}>
              Send quotation request
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(reviewTarget)}
        onClose={() => setReviewTarget(null)}
        title={`Verified Review — ${reviewTarget?.vendorName ?? ''}`}
      >
        <form onSubmit={submitReview} style={{ display: 'grid', gap: 12 }}>
          {!reviewTarget?.sourceId && (
            <div className="form-row">
              <SelectField
                label="Transaction type"
                value={revSourceType}
                onChange={(e) => setRevSourceType(e.target.value as VendorReviewSource)}
              >
                <option value="quotation">Accepted quotation</option>
                <option value="bill">Posted supplier bill</option>
                <option value="receipt">Receipt</option>
              </SelectField>
              <TextField
                label="Transaction ID"
                required
                value={revSourceId}
                onChange={(e) => setRevSourceId(e.target.value)}
              />
            </div>
          )}
          <div className="form-row">
            <SelectField
              label="Product quality (1-5)"
              value={revQuality}
              onChange={(e) => setRevQuality(e.target.value)}
            >
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Delivery timeliness"
              value={revDelivery}
              onChange={(e) => setRevDelivery(e.target.value)}
            >
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </SelectField>
          </div>
          <div className="form-row">
            <SelectField
              label="Pricing fairness"
              value={revPricing}
              onChange={(e) => setRevPricing(e.target.value)}
            >
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Communication"
              value={revComm}
              onChange={(e) => setRevComm(e.target.value)}
            >
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Order accuracy"
              value={revAccuracy}
              onChange={(e) => setRevAccuracy(e.target.value)}
            >
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </SelectField>
          </div>
          <TextAreaField
            label="Review comment"
            required
            rows={3}
            value={revComment}
            onChange={(e) => setRevComment(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setReviewTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === reviewTarget?.vendorId}>
              Publish verified review
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(complaintVendor)}
        onClose={() => setComplaintVendor(null)}
        title={`File Complaint — ${complaintVendor?.trading_name ?? ''}`}
      >
        <form onSubmit={submitComplaint} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Category"
            value={compCategory}
            onChange={(e) => setCompCategory(e.target.value as VendorComplaintCategory)}
          >
            {VENDOR_COMPLAINT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c.replace(/_/g, ' ')}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Order / quotation reference (optional)"
            value={compRef}
            onChange={(e) => setCompRef(e.target.value)}
          />
          <TextAreaField
            label="Incident details"
            required
            rows={3}
            value={compDesc}
            onChange={(e) => setCompDesc(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setComplaintVendor(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={busyId === complaintVendor?.id}>
              Submit complaint
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
