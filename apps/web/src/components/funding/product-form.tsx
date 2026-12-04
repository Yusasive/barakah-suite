'use client';

import {
  Alert,
  Badge,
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
  type FundingConfig,
  type FundingProductKey,
} from '@barakah/contracts';
import { useState, type FormEvent } from 'react';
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

const moneyToKoboNumber = (val: string): number => {
  if (!val.trim()) return 0;
  const k = parseNairaToKobo(val);
  return k !== null && k >= 0n ? Number(k) : 0;
};

export function ProductForm({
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
  const [reqOpen, setReqOpen] = useState(false);
  const [reqBusy, setReqBusy] = useState(false);
  const [reqForm, setReqForm] = useState({
    supplierName: '',
    contactPerson: '',
    phone: '',
    email: '',
    category: '',
    location: '',
    notes: '',
  });

  const [moneyDrafts, setMoneyDrafts] = useState<Record<string, string>>(() => ({
    unitPriceKobo: koboToMoneyInput(answers.unitPriceKobo),
    estimatedCostKobo: koboToMoneyInput(answers.estimatedCostKobo),
    amountRequestedKobo: koboToMoneyInput(answers.amountRequestedKobo),
    totalProjectCostKobo: koboToMoneyInput(answers.totalProjectCostKobo),
    applicantCapitalContributionKobo: koboToMoneyInput(answers.applicantCapitalContributionKobo),
    fundingRequestedKobo: koboToMoneyInput(answers.fundingRequestedKobo),
    capitalRequiredKobo: koboToMoneyInput(answers.capitalRequiredKobo),
  }));

  const setField = (key: string, val: unknown) => {
    onChange({ ...answers, [key]: val });
  };

  const setMoneyField = (key: string, raw: string) => {
    setMoneyDrafts((prev) => ({ ...prev, [key]: raw }));
    const kobo = moneyToKoboNumber(raw);
    const updated: Record<string, unknown> = { ...answers, [key]: kobo };
    if ((productKey === 'murabaha' || productKey === 'micro_murabaha') && key === 'unitPriceKobo') {
      updated.estimatedCostKobo = computeMurabahaEstimatedCost(Number(answers.quantity ?? 0), kobo);
      if (answers.vendorProductId) {
        const vend = vendors.find((v) => v.id === answers.vendorId);
        const prod = vend?.products.find((p) => p.id === answers.vendorProductId);
        updated.priceSource =
          prod?.pricingMode === 'fixed' && prod.unitPrice === kobo
            ? 'vendor_catalogue'
            : 'supplier_quotation';
      } else {
        updated.priceSource = 'supplier_quotation';
      }
    }
    onChange(updated);
  };

  const submitSupplierReq = async (e: FormEvent) => {
    e.preventDefault();
    setReqBusy(true);
    try {
      await api('/funding/supplier-registration-requests', {
        method: 'POST',
        body: { applicationId, ...reqForm },
      });
      toast('Supplier registration request routed to vendor onboarding.', 'success');
      setReqOpen(false);
      setReqForm({
        supplierName: '',
        contactPerson: '',
        phone: '',
        email: '',
        category: '',
        location: '',
        notes: '',
      });
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setReqBusy(false);
    }
  };

  if (productKey === 'murabaha' || productKey === 'micro_murabaha') {
    const selectedVendor = vendors.find((v) => v.id === answers.vendorId);
    const selectedProduct = selectedVendor?.products.find((p) => p.id === answers.vendorProductId);
    const qty = Number(answers.quantity ?? 0);
    const unitPriceKobo = Number(answers.unitPriceKobo ?? 0);
    const estimatedCostKobo = computeMurabahaEstimatedCost(qty, unitPriceKobo);
    const priceSource =
      (answers.priceSource as string) ||
      (selectedProduct?.pricingMode === 'fixed' && selectedProduct.unitPrice !== null
        ? 'vendor_catalogue'
        : 'supplier_quotation');
    const isMicro = productKey === 'micro_murabaha';
    const exceedsMicro = isMicro && estimatedCostKobo > config.microMurabahaMaxKobo;

    return (
      <div style={{ display: 'grid', gap: 16 }}>
        {isMicro && (
          <Alert tone={exceedsMicro ? 'danger' : 'info'}>
            Micro-Murabaha maximum financing limit:{' '}
            <strong>{formatNaira(String(config.microMurabahaMaxKobo))}</strong>.
            {config.microMurabahaSimplified ? ' Simplified specifications enabled.' : ''}
            {exceedsMicro
              ? ' Current estimated cost exceeds this limit — adjust quantity or apply for standard Murabaha.'
              : ''}
          </Alert>
        )}

        <div className="cols-2">
          <TextField
            label="Goods or asset required"
            required
            disabled={readOnly}
            value={String(answers.goodsOrAsset ?? '')}
            onChange={(e) => setField('goodsOrAsset', e.target.value)}
            placeholder="e.g. Commercial solar freezer / raw flour bags"
          />
          <TextField
            label="Purchase purpose"
            required
            disabled={readOnly}
            value={String(answers.purchasePurpose ?? '')}
            onChange={(e) => setField('purchasePurpose', e.target.value)}
            placeholder="e.g. Expand cold-chain storage or fulfill wholesale orders"
          />
        </div>

        <TextAreaField
          label={
            isMicro && config.microMurabahaSimplified
              ? 'Specifications (optional for Micro-Murabaha)'
              : 'Specifications'
          }
          rows={2}
          disabled={readOnly}
          required={!isMicro || !config.microMurabahaSimplified}
          value={String(answers.specifications ?? '')}
          onChange={(e) => setField('specifications', e.target.value)}
          placeholder="Model, capacity, dimensions, grade, or packaging details"
        />

        <div className="cols-2">
          <div>
            <SelectField
              label="Verified supplier (Vendor Database)"
              required
              disabled={readOnly}
              value={String(answers.vendorId ?? '')}
              onChange={(e) => {
                const vendorId = e.target.value;
                onChange({
                  ...answers,
                  vendorId,
                  vendorProductId: '',
                  priceSource: 'supplier_quotation',
                });
              }}
              hint="Only active, verified vendors in the Vendor Database are eligible."
            >
              <option value="">Select verified vendor…</option>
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
                  <Icon name="store" size="sm" /> Request Supplier Registration
                </Button>
              </div>
            )}
          </div>

          <SelectField
            label="Catalogue item (optional)"
            disabled={readOnly || !selectedVendor || selectedVendor.products.length === 0}
            value={String(answers.vendorProductId ?? '')}
            onChange={(e) => {
              const pid = e.target.value;
              const prod = selectedVendor?.products.find((p) => p.id === pid);
              if (prod && prod.pricingMode === 'fixed' && prod.unitPrice !== null) {
                const newQty = Number(answers.quantity ?? 1) || 1;
                setMoneyDrafts((prev) => ({
                  ...prev,
                  unitPriceKobo: koboToMoneyInput(prod.unitPrice),
                }));
                onChange({
                  ...answers,
                  vendorProductId: pid,
                  goodsOrAsset: answers.goodsOrAsset || prod.name,
                  quantity: newQty,
                  unitPriceKobo: prod.unitPrice,
                  priceSource: 'vendor_catalogue',
                  estimatedCostKobo: computeMurabahaEstimatedCost(newQty, prod.unitPrice),
                });
              } else {
                onChange({
                  ...answers,
                  vendorProductId: pid || null,
                  priceSource: 'supplier_quotation',
                });
              }
            }}
            hint={
              selectedVendor && selectedVendor.products.length === 0
                ? 'No fixed catalogue price available — upload a supplier quotation below.'
                : 'Selecting a fixed-price item auto-fills catalogue pricing.'
            }
          >
            <option value="">Custom / Quotation item</option>
            {(selectedVendor?.products ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.sku}) —{' '}
                {p.unitPrice !== null ? formatNaira(String(p.unitPrice)) : 'Quote required'}
              </option>
            ))}
          </SelectField>
        </div>

        <div className="cols-3">
          <TextField
            label="Quantity"
            type="number"
            min="0.001"
            step="any"
            required
            disabled={readOnly}
            value={answers.quantity ? String(answers.quantity) : ''}
            onChange={(e) => {
              const q = Number(e.target.value || 0);
              onChange({
                ...answers,
                quantity: q,
                estimatedCostKobo: computeMurabahaEstimatedCost(
                  q,
                  Number(answers.unitPriceKobo ?? 0),
                ),
              });
            }}
          />
          <MoneyField
            label="Unit price (₦)"
            required
            disabled={readOnly || priceSource === 'vendor_catalogue'}
            value={moneyDrafts.unitPriceKobo ?? ''}
            onChange={(e) => setMoneyField('unitPriceKobo', e.target.value)}
            hint={
              priceSource === 'vendor_catalogue'
                ? 'Locked to verified vendor catalogue price'
                : 'Enter unit price from supplier quotation'
            }
          />
          <div>
            <div className="small muted" style={{ marginBlockEnd: 6 }}>
              Estimated cost (Qty × Unit price)
            </div>
            <div
              className="num"
              style={{
                fontSize: '1.25rem',
                fontWeight: 700,
                paddingBlock: 6,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <span>{formatNaira(String(estimatedCostKobo)) || '₦0.00'}</span>
              <Badge tone={priceSource === 'vendor_catalogue' ? 'success' : 'info'}>
                {priceSource === 'vendor_catalogue' ? 'Catalogue price' : 'Supplier quotation'}
              </Badge>
            </div>
          </div>
        </div>

        {priceSource === 'supplier_quotation' && (
          <Alert tone="warning">
            Because a fixed vendor catalogue price is unavailable, upload an authenticated supplier
            quotation or pro forma invoice in Supporting Documents below before submitting.
          </Alert>
        )}

        <TextField
          label="Quotation / Pro forma reference"
          disabled={readOnly}
          value={String(answers.quotationReference ?? '')}
          onChange={(e) => setField('quotationReference', e.target.value)}
          placeholder="e.g. QTN-2026-0142"
        />

        <TextAreaField
          label="Supporting notes"
          rows={2}
          disabled={readOnly}
          value={String(answers.supportingNotes ?? '')}
          onChange={(e) => setField('supportingNotes', e.target.value)}
        />

        <Modal
          open={reqOpen}
          onClose={() => setReqOpen(false)}
          title="Request Supplier Registration"
        >
          <form onSubmit={submitSupplierReq} style={{ display: 'grid', gap: 12 }}>
            <p className="small muted">
              Suppliers must be verified in the Vendor Database before a Murabaha / Micro-Murabaha
              application can be submitted. Submit their details here to route them through vendor
              onboarding.
            </p>
            <TextField
              label="Supplier business name"
              required
              value={reqForm.supplierName}
              onChange={(e) => setReqForm({ ...reqForm, supplierName: e.target.value })}
            />
            <div className="cols-2">
              <TextField
                label="Category"
                required
                value={reqForm.category}
                onChange={(e) => setReqForm({ ...reqForm, category: e.target.value })}
                placeholder="e.g. Industrial Equipment"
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
            <TextAreaField
              label="Notes"
              rows={2}
              value={reqForm.notes}
              onChange={(e) => setReqForm({ ...reqForm, notes: e.target.value })}
            />
            <div className="actions" style={{ justifyContent: 'flex-end' }}>
              <Button type="button" variant="secondary" onClick={() => setReqOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={reqBusy}>
                Submit registration request
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    );
  }

  if (productKey === 'ijarah') {
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <div className="cols-2">
          <TextField
            label="Asset or equipment required"
            required
            disabled={readOnly}
            value={String(answers.assetOrEquipment ?? '')}
            onChange={(e) => setField('assetOrEquipment', e.target.value)}
          />
          <TextField
            label="Intended business use"
            required
            disabled={readOnly}
            value={String(answers.intendedBusinessUse ?? '')}
            onChange={(e) => setField('intendedBusinessUse', e.target.value)}
          />
        </div>
        <TextAreaField
          label="Specifications"
          rows={3}
          required
          disabled={readOnly}
          value={String(answers.specifications ?? '')}
          onChange={(e) => setField('specifications', e.target.value)}
        />
        <div className="cols-3">
          <TextField
            label="Quantity"
            type="number"
            min="1"
            step="any"
            required
            disabled={readOnly}
            value={answers.quantity ? String(answers.quantity) : ''}
            onChange={(e) => setField('quantity', Number(e.target.value || 0))}
          />
          <MoneyField
            label="Estimated cost / quotation (₦)"
            required
            disabled={readOnly}
            value={moneyDrafts.estimatedCostKobo ?? ''}
            onChange={(e) => setMoneyField('estimatedCostKobo', e.target.value)}
          />
          <SelectField
            label="Preferred lease duration"
            required
            disabled={readOnly}
            value={String(answers.leaseDurationMonths ?? config.ijarahLeaseDurations[0] ?? 12)}
            onChange={(e) => setField('leaseDurationMonths', Number(e.target.value))}
          >
            {config.ijarahLeaseDurations.map((m) => (
              <option key={m} value={m}>
                {m} months
              </option>
            ))}
          </SelectField>
        </div>
        <TextField
          label="Preferred supplier (optional)"
          disabled={readOnly}
          value={String(answers.preferredSupplier ?? '')}
          onChange={(e) => setField('preferredSupplier', e.target.value)}
        />
        <TextAreaField
          label="Supporting notes"
          rows={2}
          disabled={readOnly}
          value={String(answers.supportingNotes ?? '')}
          onChange={(e) => setField('supportingNotes', e.target.value)}
        />
      </div>
    );
  }

  if (productKey === 'istisna') {
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <TextField
          label="Item to manufacture or project to construct"
          required
          disabled={readOnly}
          value={String(answers.itemOrProject ?? '')}
          onChange={(e) => setField('itemOrProject', e.target.value)}
        />
        <TextAreaField
          label="Scope of work"
          rows={3}
          required
          disabled={readOnly}
          value={String(answers.scopeOfWork ?? '')}
          onChange={(e) => setField('scopeOfWork', e.target.value)}
        />
        <TextAreaField
          label="Technical specifications"
          rows={2}
          required
          disabled={readOnly}
          value={String(answers.specifications ?? '')}
          onChange={(e) => setField('specifications', e.target.value)}
        />
        <div className="cols-3">
          <TextField
            label="Quantity"
            type="number"
            min="1"
            step="any"
            required
            disabled={readOnly}
            value={answers.quantity ? String(answers.quantity) : ''}
            onChange={(e) => setField('quantity', Number(e.target.value || 0))}
          />
          <TextField
            label="Required delivery date"
            type="date"
            required
            disabled={readOnly}
            value={String(answers.requiredDeliveryDate ?? '')}
            onChange={(e) => setField('requiredDeliveryDate', e.target.value)}
          />
          <MoneyField
            label="Estimated cost (₦)"
            required
            disabled={readOnly}
            value={moneyDrafts.estimatedCostKobo ?? ''}
            onChange={(e) => setMoneyField('estimatedCostKobo', e.target.value)}
          />
        </div>
        <TextField
          label="Quality standards"
          required
          disabled={readOnly}
          value={String(answers.qualityStandards ?? '')}
          onChange={(e) => setField('qualityStandards', e.target.value)}
        />
        <TextField
          label="Contractor or manufacturer details (where known)"
          disabled={readOnly}
          value={String(answers.contractorDetails ?? '')}
          onChange={(e) => setField('contractorDetails', e.target.value)}
        />
        <TextAreaField
          label="Project / manufacturing milestones"
          rows={3}
          required
          disabled={readOnly}
          value={String(answers.milestones ?? '')}
          onChange={(e) => setField('milestones', e.target.value)}
          placeholder="List stages, completion dates, and milestone amounts"
        />
        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input
            type="checkbox"
            disabled={readOnly}
            checked={Boolean(answers.hasDrawings)}
            onChange={(e) => setField('hasDrawings', e.target.checked)}
          />
          <span className="small">Technical drawings or plans attached below</span>
        </label>
        <TextAreaField
          label="Supporting notes"
          rows={2}
          disabled={readOnly}
          value={String(answers.supportingNotes ?? '')}
          onChange={(e) => setField('supportingNotes', e.target.value)}
        />
      </div>
    );
  }

  if (productKey === 'qard_hasan') {
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <div className="cols-2">
          <MoneyField
            label="Amount requested (₦)"
            required
            disabled={readOnly}
            value={moneyDrafts.amountRequestedKobo ?? ''}
            onChange={(e) => setMoneyField('amountRequestedKobo', e.target.value)}
          />
          <TextField
            label="Proposed repayment period (months)"
            type="number"
            min="1"
            max="120"
            required
            disabled={readOnly}
            value={answers.proposedRepaymentMonths ? String(answers.proposedRepaymentMonths) : ''}
            onChange={(e) => setField('proposedRepaymentMonths', Number(e.target.value || 0))}
          />
        </div>
        <TextField
          label="Purpose"
          required
          disabled={readOnly}
          value={String(answers.purpose ?? '')}
          onChange={(e) => setField('purpose', e.target.value)}
        />
        <TextAreaField
          label="Intended use of funds"
          rows={2}
          required
          disabled={readOnly}
          value={String(answers.intendedUseOfFunds ?? '')}
          onChange={(e) => setField('intendedUseOfFunds', e.target.value)}
        />
        <TextAreaField
          label="Business need"
          rows={2}
          required
          disabled={readOnly}
          value={String(answers.businessNeed ?? '')}
          onChange={(e) => setField('businessNeed', e.target.value)}
        />
        <TextAreaField
          label="Repayment capacity (pre-filled from business records where available)"
          rows={3}
          required
          disabled={readOnly}
          value={String(answers.repaymentCapacitySummary ?? '')}
          onChange={(e) => setField('repaymentCapacitySummary', e.target.value)}
        />
        <TextAreaField
          label="Supporting notes"
          rows={2}
          disabled={readOnly}
          value={String(answers.supportingNotes ?? '')}
          onChange={(e) => setField('supportingNotes', e.target.value)}
        />
      </div>
    );
  }

  if (productKey === 'salam') {
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <div className="cols-2">
          <TextField
            label="Commodity or produce"
            required
            disabled={readOnly}
            value={String(answers.commodityOrProduce ?? '')}
            onChange={(e) => setField('commodityOrProduce', e.target.value)}
          />
          <TextField
            label="Grade"
            required
            disabled={readOnly}
            value={String(answers.grade ?? '')}
            onChange={(e) => setField('grade', e.target.value)}
            placeholder="e.g. Export Grade A"
          />
        </div>
        <div className="cols-3">
          <TextField
            label="Quantity"
            type="number"
            min="0.01"
            step="any"
            required
            disabled={readOnly}
            value={answers.quantity ? String(answers.quantity) : ''}
            onChange={(e) => setField('quantity', Number(e.target.value || 0))}
          />
          <TextField
            label="Unit"
            required
            disabled={readOnly}
            value={String(answers.unit ?? '')}
            onChange={(e) => setField('unit', e.target.value)}
            placeholder="e.g. 50kg bags / metric tonnes"
          />
          <MoneyField
            label="Estimated financing value (₦)"
            required
            disabled={readOnly}
            value={moneyDrafts.estimatedCostKobo ?? ''}
            onChange={(e) => setMoneyField('estimatedCostKobo', e.target.value)}
          />
        </div>
        <div className="cols-2">
          <TextField
            label="Quality and specifications"
            required
            disabled={readOnly}
            value={String(answers.qualityAndSpecifications ?? '')}
            onChange={(e) => setField('qualityAndSpecifications', e.target.value)}
          />
          <TextField
            label="Packaging requirements"
            required
            disabled={readOnly}
            value={String(answers.packaging ?? '')}
            onChange={(e) => setField('packaging', e.target.value)}
          />
        </div>
        <div className="cols-2">
          <TextField
            label="Required delivery date"
            type="date"
            required
            disabled={readOnly}
            value={String(answers.deliveryDate ?? '')}
            onChange={(e) => setField('deliveryDate', e.target.value)}
          />
          <TextField
            label="Delivery location"
            required
            disabled={readOnly}
            value={String(answers.deliveryLocation ?? '')}
            onChange={(e) => setField('deliveryLocation', e.target.value)}
          />
        </div>
        <TextField
          label="Production source or supplier"
          required
          disabled={readOnly}
          value={String(answers.productionSourceOrSupplier ?? '')}
          onChange={(e) => setField('productionSourceOrSupplier', e.target.value)}
        />
        <TextAreaField
          label="Evidence of production or supply capacity"
          rows={3}
          required
          disabled={readOnly}
          value={String(answers.supplyCapacityEvidence ?? '')}
          onChange={(e) => setField('supplyCapacityEvidence', e.target.value)}
        />
        <TextAreaField
          label="Supporting notes"
          rows={2}
          disabled={readOnly}
          value={String(answers.supportingNotes ?? '')}
          onChange={(e) => setField('supportingNotes', e.target.value)}
        />
      </div>
    );
  }

  if (productKey === 'musharakah') {
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <Alert tone="info">
          <strong>Musharakah Joint Equity Partnership:</strong> Capital contributions and
          profit-sharing ratios depend on declared project cost and applicant contribution.
        </Alert>
        <div className="cols-2">
          <TextAreaField
            label="Business profile"
            rows={2}
            required
            disabled={readOnly}
            value={String(answers.businessProfileSummary ?? '')}
            onChange={(e) => setField('businessProfileSummary', e.target.value)}
          />
          <TextAreaField
            label="Business activity"
            rows={2}
            required
            disabled={readOnly}
            value={String(answers.businessActivity ?? '')}
            onChange={(e) => setField('businessActivity', e.target.value)}
          />
        </div>
        <TextAreaField
          label="Partnership purpose"
          rows={2}
          required
          disabled={readOnly}
          value={String(answers.partnershipPurpose ?? '')}
          onChange={(e) => setField('partnershipPurpose', e.target.value)}
        />
        <div className="cols-3">
          <MoneyField
            label="Total project cost (₦)"
            required
            disabled={readOnly}
            value={moneyDrafts.totalProjectCostKobo ?? ''}
            onChange={(e) => setMoneyField('totalProjectCostKobo', e.target.value)}
          />
          <MoneyField
            label="Applicant own capital contribution (₦)"
            required
            disabled={readOnly}
            value={moneyDrafts.applicantCapitalContributionKobo ?? ''}
            onChange={(e) => setMoneyField('applicantCapitalContributionKobo', e.target.value)}
          />
          <MoneyField
            label="Funding requested (₦)"
            required
            disabled={readOnly}
            value={moneyDrafts.fundingRequestedKobo ?? ''}
            onChange={(e) => setMoneyField('fundingRequestedKobo', e.target.value)}
          />
        </div>
        <TextAreaField
          label="Breakdown of how funds will be used"
          rows={3}
          required
          disabled={readOnly}
          value={String(answers.useOfFundsBreakdown ?? '')}
          onChange={(e) => setField('useOfFundsBreakdown', e.target.value)}
        />
        <TextAreaField
          label="Business performance summary"
          rows={3}
          required
          disabled={readOnly}
          value={String(answers.businessPerformanceSummary ?? '')}
          onChange={(e) => setField('businessPerformanceSummary', e.target.value)}
        />
        <TextAreaField
          label="Supporting notes"
          rows={2}
          disabled={readOnly}
          value={String(answers.supportingNotes ?? '')}
          onChange={(e) => setField('supportingNotes', e.target.value)}
        />
      </div>
    );
  }

  // Mudarabah (distinct form)
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Alert tone="info">
        <strong>Mudarabah Trust Financing:</strong> Capital is invested for the applicant (Mudarib)
        to manage solely according to the submitted business plan and projections.
      </Alert>
      <div className="cols-2">
        <TextAreaField
          label="Business profile"
          rows={2}
          required
          disabled={readOnly}
          value={String(answers.businessProfileSummary ?? '')}
          onChange={(e) => setField('businessProfileSummary', e.target.value)}
        />
        <TextAreaField
          label="Business activity"
          rows={2}
          required
          disabled={readOnly}
          value={String(answers.businessActivity ?? '')}
          onChange={(e) => setField('businessActivity', e.target.value)}
        />
      </div>

      <label
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: 12,
          border: '1px solid var(--line)',
          borderRadius: 8,
        }}
      >
        <input
          type="checkbox"
          required
          disabled={readOnly}
          checked={Boolean(answers.applicantManagesBusinessConfirmed)}
          onChange={(e) => setField('applicantManagesBusinessConfirmed', e.target.checked)}
        />
        <span>
          <strong>Mudarib management confirmation:</strong> I confirm that the applicant will
          directly manage the business or investment.
        </span>
      </label>

      <div className="cols-2">
        <TextField
          label="Financing purpose"
          required
          disabled={readOnly}
          value={String(answers.financingPurpose ?? '')}
          onChange={(e) => setField('financingPurpose', e.target.value)}
        />
        <MoneyField
          label="Capital required (₦)"
          required
          disabled={readOnly}
          value={moneyDrafts.capitalRequiredKobo ?? ''}
          onChange={(e) => setMoneyField('capitalRequiredKobo', e.target.value)}
        />
      </div>

      <TextAreaField
        label="Breakdown of how funds will be used"
        rows={3}
        required
        disabled={readOnly}
        value={String(answers.useOfFundsBreakdown ?? '')}
        onChange={(e) => setField('useOfFundsBreakdown', e.target.value)}
      />
      <div className="cols-2">
        <TextAreaField
          label="Management experience"
          rows={3}
          required
          disabled={readOnly}
          value={String(answers.managementExperience ?? '')}
          onChange={(e) => setField('managementExperience', e.target.value)}
        />
        <TextAreaField
          label="Existing business performance (where applicable)"
          rows={3}
          disabled={readOnly}
          value={String(answers.existingPerformanceSummary ?? '')}
          onChange={(e) => setField('existingPerformanceSummary', e.target.value)}
        />
      </div>
      <TextAreaField
        label="Business plan summary"
        rows={3}
        required
        disabled={readOnly}
        value={String(answers.businessPlanSummary ?? '')}
        onChange={(e) => setField('businessPlanSummary', e.target.value)}
      />
      <TextAreaField
        label="Financial projections"
        rows={3}
        required
        disabled={readOnly}
        value={String(answers.financialProjections ?? '')}
        onChange={(e) => setField('financialProjections', e.target.value)}
      />
      <div className="cols-2">
        <TextAreaField
          label="Execution timeline"
          rows={2}
          required
          disabled={readOnly}
          value={String(answers.timeline ?? '')}
          onChange={(e) => setField('timeline', e.target.value)}
        />
        <TextAreaField
          label="Key assumptions"
          rows={2}
          required
          disabled={readOnly}
          value={String(answers.keyAssumptions ?? '')}
          onChange={(e) => setField('keyAssumptions', e.target.value)}
        />
      </div>
      <TextAreaField
        label="Supporting notes"
        rows={2}
        disabled={readOnly}
        value={String(answers.supportingNotes ?? '')}
        onChange={(e) => setField('supportingNotes', e.target.value)}
      />
    </div>
  );
}
