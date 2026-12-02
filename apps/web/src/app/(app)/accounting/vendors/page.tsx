'use client';

import {
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHead,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';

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
  rating_avg: string;
  review_count: number;
  available_product_count: number;
  already_supplier: boolean;
}

export default function VendorDatabasePage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [stateLoc, setStateLoc] = useState('');
  const [minRating, setMinRating] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [quoteVendor, setQuoteVendor] = useState<DirectoryVendor | null>(null);
  const [qty, setQty] = useState('10');
  const [location, setLocation] = useState('');
  const [message, setMessage] = useState('');

  const q = useApi<{ vendors: DirectoryVendor[] }>('/vendor/directory', {
    q: search || undefined,
    category: category || undefined,
    state: stateLoc || undefined,
    minRating: minRating || undefined,
  });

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
          message,
        },
      });
      toast(`Quotation request sent to ${quoteVendor.trading_name}`, 'success');
      setQuoteVendor(null);
      setMessage('');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const vendors = q.data?.vendors ?? [];

  return (
    <>
      <PageHead
        title="Vendor Database"
        sub="Discover verified B2B suppliers across the Barakah Vendor Network, request quotations, and add trusted vendors directly to your Suppliers list."
      />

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
            Only approved, subscribed vendors with available published stock appear in the Vendor
            Database.
          </EmptyState>
        </Card>
      ) : (
        <div className="cols-2">
          {vendors.map((v) => (
            <Card key={v.id} className="lift">
              <div className="card-head" style={{ alignItems: 'flex-start' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <h3>{v.trading_name}</h3>
                    <Badge tone="success">Verified</Badge>
                    {v.featured && <Badge tone="warning">Featured</Badge>}
                  </div>
                  <p className="small muted" style={{ marginBlockStart: 4 }}>
                    {v.category} · {v.state ?? 'Nigeria'} · {v.available_product_count} available
                    product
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
                <Button small variant="secondary" onClick={() => setQuoteVendor(v)}>
                  Request Quotation
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={Boolean(quoteVendor)}
        onClose={() => setQuoteVendor(null)}
        title={
          quoteVendor ? `Request quotation — ${quoteVendor.trading_name}` : 'Request quotation'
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
    </>
  );
}
