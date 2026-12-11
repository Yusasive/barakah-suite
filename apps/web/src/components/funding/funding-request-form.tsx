'use client';

import {
  Alert,
  Button,
  formatNaira,
  Icon,
  Modal,
  MoneyField,
  parseNairaToKobo,
  SelectField,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import {
  computeMurabahaEstimatedCost,
  VENDOR_EVIDENCE_REQUIRED,
  type FundingConfig,
  type FundingDocumentRef,
  type FundingProductKey,
} from '@barakah/contracts';
import { useState, type FormEvent } from 'react';
import { DocumentField } from '@/components/funding/document-field';
import { api } from '@/lib/api';

export interface VerifiedVendorProduct {
  id: string;
  sku: string;
  name: string;
  pricingMode: string;
  unitPrice: number | null;
  unitLabel: string;
  availableQty: number;
  isService: boolean;
}

export interface VerifiedVendorOption {
  id: string;
  vendorCode: string;
  tradingName: string;
  businessType: string;
  category: string;
  state: string | null;
  products: VerifiedVendorProduct[];
}

const koboToMoneyInput = (kobo: unknown): string => {
  const n = Number(kobo ?? 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  const whole = Math.floor(n / 100);
  const rem = Math.round(n % 100);
  return rem === 0 ? String(whole) : `${whole}.${String(rem).padStart(2, '0')}`;
};

const EMPTY_SUPPLIER = {
  supplierName: '',
  contactPerson: '',
  phone: '',
  email: '',
  category: '',
  location: '',
  notes: '',
};

/** What is still missing before the short form can be submitted, or null when it is complete. */
export function fundingRequestProblem(answers: Record<string, unknown>): string | null {
  if (String(answers.fundingPurpose ?? '').trim().length < 3)
    return 'Say what you need the funding for.';
  if (!(Number(answers.amountRequestedKobo ?? 0) > 0)) return 'Enter how much you need.';
  if (!answers.vendorDocument && !answers.vendorId) return VENDOR_EVIDENCE_REQUIRED;
  if (answers.vendorProductId && !(Number(answers.quantity ?? 0) > 0))
    return 'Enter the quantity you need.';
  return null;
}

/**
 * The funding application form, the same for every product: what the money is for, how much,
 * and evidence of the vendor, a document from them or a vendor chosen from the database.
 */
export function FundingRequestForm({
  productKey,
  answers,
  onChange,
  config,
  vendors,
  applicationId,
  readOnly = false,
}: {
  productKey: FundingProductKey;
  answers: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  config: FundingConfig;
  vendors: VerifiedVendorOption[];
  applicationId: string;
  readOnly?: boolean;
}) {
  const toast = useToast();
  const [amountDraft, setAmountDraft] = useState(() =>
    koboToMoneyInput(answers.amountRequestedKobo),
  );
  const [reqOpen, setReqOpen] = useState(false);
  const [reqBusy, setReqBusy] = useState(false);
  const [reqForm, setReqForm] = useState(EMPTY_SUPPLIER);

  const set = (patch: Record<string, unknown>) => onChange({ ...answers, ...patch });

  const vendor = vendors.find((v) => v.id === answers.vendorId);
  const item = vendor?.products.find((p) => p.id === answers.vendorProductId);
  const quantity = Number(answers.quantity ?? 0);
  const amountKobo = Number(answers.amountRequestedKobo ?? 0);
  const catalogueKobo =
    item && item.pricingMode === 'fixed' && item.unitPrice !== null && quantity > 0
      ? computeMurabahaEstimatedCost(quantity, item.unitPrice)
      : 0;
  const overMicroLimit =
    productKey === 'micro_murabaha' && amountKobo > config.microMurabahaMaxKobo;

  const setAmount = (raw: string) => {
    setAmountDraft(raw);
    const k = raw.trim() ? parseNairaToKobo(raw) : 0n;
    set({ amountRequestedKobo: k !== null && k > 0n ? Number(k) : 0 });
  };

  const submitSupplierReq = async (e: FormEvent) => {
    e.preventDefault();
    setReqBusy(true);
    try {
      await api('/funding/supplier-registration-requests', {
        method: 'POST',
        body: { applicationId, ...reqForm },
      });
      toast('Thanks. We will invite this vendor to join Barakah Suite.', 'success');
      setReqOpen(false);
      setReqForm(EMPTY_SUPPLIER);
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setReqBusy(false);
    }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <TextAreaField
        label="What do you need funding for?"
        required
        rows={3}
        disabled={readOnly}
        value={String(answers.fundingPurpose ?? '')}
        onChange={(e) => set({ fundingPurpose: e.target.value })}
        placeholder="e.g. 200 bags of rice to restock before the dry season"
      />

      <MoneyField
        label="How much do you need?"
        required
        disabled={readOnly}
        value={amountDraft}
        onChange={(e) => setAmount(e.target.value)}
        placeholder="2,500,000"
      />

      {overMicroLimit && (
        <Alert tone="danger">
          Micro-Murabaha is limited to {formatNaira(String(config.microMurabahaMaxKobo))}. Ask for
          less, or choose standard Murabaha instead.
        </Alert>
      )}

      <div
        style={{
          display: 'grid',
          gap: 14,
          padding: 16,
          border: '1px solid var(--line)',
          borderRadius: 8,
        }}
      >
        <div>
          <strong>Your vendor</strong>
          <p className="small muted" style={{ margin: 0 }}>
            Upload a document from your vendor, or select your vendor from Barakah Suite. You must
            do at least one.
          </p>
        </div>

        <DocumentField
          label="Upload supporting document from your vendor (e.g. invoice)"
          accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx"
          applicationId={applicationId}
          readOnly={readOnly}
          required={false}
          value={answers.vendorDocument as FundingDocumentRef | undefined}
          onChange={(ref) => set({ vendorDocument: ref ?? null })}
        />

        <div className="small muted" style={{ textAlign: 'center' }}>
          or
        </div>

        <div>
          <SelectField
            label="Select vendor from Barakah Suite database"
            disabled={readOnly}
            value={String(answers.vendorId ?? '')}
            onChange={(e) =>
              set({ vendorId: e.target.value || null, vendorProductId: null, quantity: null })
            }
            hint="Only active, verified vendors are listed."
          >
            <option value="">No vendor selected</option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.tradingName} ({v.vendorCode} · {v.category}
                {v.state ? `, ${v.state}` : ''})
              </option>
            ))}
          </SelectField>
          {!readOnly && (
            <div style={{ marginBlockStart: 6 }}>
              <Button small type="button" variant="ghost" onClick={() => setReqOpen(true)}>
                <Icon name="store" size="sm" /> My vendor is not listed
              </Button>
            </div>
          )}
        </div>

        {vendor && (
          <div className="cols-2">
            <SelectField
              label="Catalogue item (optional)"
              disabled={readOnly || vendor.products.length === 0}
              value={String(answers.vendorProductId ?? '')}
              onChange={(e) => {
                const pid = e.target.value || null;
                set({ vendorProductId: pid, quantity: pid ? quantity || 1 : null });
              }}
              hint={
                vendor.products.length === 0
                  ? 'This vendor has no catalogue items yet.'
                  : 'Pick the item you are buying, if it is listed.'
              }
            >
              <option value="">No catalogue item</option>
              {vendor.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.sku}) —{' '}
                  {p.unitPrice !== null ? formatNaira(String(p.unitPrice)) : 'Price on request'}
                </option>
              ))}
            </SelectField>
            {item && (
              <TextField
                label="Quantity"
                type="number"
                min="0.001"
                step="any"
                required
                disabled={readOnly}
                value={answers.quantity ? String(answers.quantity) : ''}
                onChange={(e) => set({ quantity: Number(e.target.value || 0) })}
                hint={
                  item.unitLabel && item.unitLabel !== 'unit' ? `In ${item.unitLabel}` : undefined
                }
              />
            )}
          </div>
        )}

        {catalogueKobo > 0 && (
          <div
            className="small"
            style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}
          >
            <span>
              Catalogue price: {quantity} × {formatNaira(String(item!.unitPrice))} ={' '}
              <strong>{formatNaira(String(catalogueKobo))}</strong>
            </span>
            {!readOnly && catalogueKobo !== amountKobo && (
              <Button
                small
                type="button"
                variant="secondary"
                onClick={() => {
                  setAmountDraft(koboToMoneyInput(catalogueKobo));
                  set({ amountRequestedKobo: catalogueKobo });
                }}
              >
                Use this amount
              </Button>
            )}
          </div>
        )}
      </div>

      <Modal open={reqOpen} onClose={() => setReqOpen(false)} title="Invite your vendor">
        <form onSubmit={submitSupplierReq} style={{ display: 'grid', gap: 12 }}>
          <p className="small muted">
            Tell us about your vendor and we will invite them to join Barakah Suite. You can still
            apply now by uploading a document from them.
          </p>
          <TextField
            label="Vendor business name"
            required
            value={reqForm.supplierName}
            onChange={(e) => setReqForm({ ...reqForm, supplierName: e.target.value })}
          />
          <div className="cols-2">
            <TextField
              label="What they sell"
              required
              value={reqForm.category}
              onChange={(e) => setReqForm({ ...reqForm, category: e.target.value })}
              placeholder="e.g. Industrial equipment"
            />
            <TextField
              label="Location / State"
              value={reqForm.location}
              onChange={(e) => setReqForm({ ...reqForm, location: e.target.value })}
            />
          </div>
          <div className="cols-2">
            <TextField
              label="Contact person"
              value={reqForm.contactPerson}
              onChange={(e) => setReqForm({ ...reqForm, contactPerson: e.target.value })}
            />
            <TextField
              label="Phone"
              value={reqForm.phone}
              onChange={(e) => setReqForm({ ...reqForm, phone: e.target.value })}
            />
          </div>
          <TextField
            label="Email"
            type="email"
            value={reqForm.email}
            onChange={(e) => setReqForm({ ...reqForm, email: e.target.value })}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setReqOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={reqBusy}>
              Send invitation request
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

/** Answers given on the older, product-specific forms, shown as they were submitted. */
export function SubmittedAnswers({ answers }: { answers: Record<string, unknown> }) {
  const rows = Object.entries(answers).filter(([, v]) => v !== null && v !== undefined && v !== '');
  return (
    <dl className="kv compact">
      {rows.map(([k, v]) => (
        <div key={k} style={{ display: 'contents' }}>
          <dt>{k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())}</dt>
          <dd style={{ whiteSpace: 'pre-wrap' }}>
            {k.endsWith('Kobo')
              ? formatNaira(String(v))
              : typeof v === 'boolean'
                ? v
                  ? 'Yes'
                  : 'No'
                : typeof v === 'object'
                  ? String((v as { fileName?: string }).fileName ?? '')
                  : String(v)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
