'use client';
import {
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
  Stat,
  StatusBadge,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import Link from 'next/link';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { ExportRows, nairaCell } from '@/components/list-export';

type Tab = 'rfqs' | 'pos' | 'grns' | 'contracts' | 'evaluations' | 'biddings';

interface Summary {
  counts: {
    rfqs: number;
    purchase_orders: number;
    goods_receipts: number;
    contracts: number;
    evaluations: number;
    biddings: number;
  };
  suppliers: Array<{ id: string; name: string }>;
  warehouses: Array<{ id: string; name: string }>;
}

interface RfqQuote {
  id: string;
  contact_id: string;
  supplier_name: string;
  quoted_amount_kobo: string;
  valid_until: string;
  notes: string | null;
  status: string;
}

interface RfqRow {
  id: string;
  rfq_no: string;
  title: string;
  response_deadline: string;
  items: Array<{ description: string; quantity: number }>;
  status: string;
  quotes: RfqQuote[];
}

interface PoRow {
  id: string;
  po_no: string;
  contact_id: string;
  supplier_name: string;
  order_date: string;
  expected_date: string;
  items: Array<{
    description: string;
    orderedQty: number;
    receivedQty: number;
    unitPriceKobo: string;
  }>;
  total_kobo: string;
  status: string;
}

interface GrnRow {
  id: string;
  grn_no: string;
  po_no: string;
  warehouse_name: string | null;
  received_date: string;
  items: Array<{
    description: string;
    receivedQty: number;
    acceptedQty: number;
    rejectedQty: number;
  }>;
}

interface ContractRow {
  id: string;
  contract_no: string;
  supplier_name: string;
  title: string;
  value_kobo: string;
  start_date: string;
  end_date: string;
  owner_name: string;
  status: string;
}

interface EvaluationRow {
  id: string;
  supplier_name: string;
  evaluator_name: string;
  total_score: string;
  recommendation: string;
  conflict_declared: boolean;
  evaluated_at: string;
}

interface BiddingSubmission {
  id: string;
  contactId: string;
  supplierName: string;
  amountKobo: string | null;
  proposal: string;
  submittedAt: string;
  sealed: boolean;
}

interface BiddingRow {
  id: string;
  bid_no: string;
  title: string;
  description: string;
  deadline: string;
  status: string;
  awarded_to_id: string | null;
  awarded_supplier_name: string | null;
  submissions: BiddingSubmission[];
}

const today = () => new Date().toISOString().slice(0, 10);

export default function ProcurementPage() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('rfqs');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [rfqs, setRfqs] = useState<RfqRow[]>([]);
  const [pos, setPos] = useState<PoRow[]>([]);
  const [grns, setGrns] = useState<GrnRow[]>([]);
  const [contracts, setContracts] = useState<ContractRow[]>([]);
  const [evals, setEvals] = useState<EvaluationRow[]>([]);
  const [biddings, setBiddings] = useState<BiddingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // RFQ modals
  const [rfqOpen, setRfqOpen] = useState(false);
  const [rfqTitle, setRfqTitle] = useState('');
  const [rfqDeadline, setRfqDeadline] = useState('2026-12-31');
  const [rfqItemDesc, setRfqItemDesc] = useState('');
  const [rfqItemQty, setRfqItemQty] = useState('10');
  const [quoteTarget, setQuoteTarget] = useState<RfqRow | null>(null);
  const [quoteSupplierId, setQuoteSupplierId] = useState('');
  const [quoteAmount, setQuoteAmount] = useState('');
  const [quoteValid, setQuoteValid] = useState('2026-12-31');

  // PO modal
  const [poOpen, setPoOpen] = useState(false);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poItemDesc, setPoItemDesc] = useState('');
  const [poItemQty, setPoItemQty] = useState('10');
  const [poUnitPrice, setPoUnitPrice] = useState('');
  const [poExpectedDate, setPoExpectedDate] = useState('2026-12-31');

  // GRN modal
  const [grnTarget, setGrnTarget] = useState<PoRow | null>(null);
  const [grnWarehouseId, setGrnWarehouseId] = useState('');
  const [grnQty, setGrnQty] = useState('1');

  // Contract modal
  const [contractOpen, setContractOpen] = useState(false);
  const [cSupplierId, setCSupplierId] = useState('');
  const [cTitle, setCTitle] = useState('');
  const [cScope, setCScope] = useState('');
  const [cValue, setCValue] = useState('');
  const [cOwner, setCOwner] = useState('');

  // Evaluation modal
  const [evalOpen, setEvalOpen] = useState(false);
  const [eSupplierId, setESupplierId] = useState('');
  const [eEvaluator, setEEvaluator] = useState('');
  const [eScore, setEScore] = useState('85');
  const [eRec, setERec] = useState('Recommended for approved vendor panel');

  // Sealed Bidding modals
  const [bidOpen, setBidOpen] = useState(false);
  const [bTitle, setBTitle] = useState('');
  const [bDesc, setBDesc] = useState('');
  const [subTarget, setSubTarget] = useState<BiddingRow | null>(null);
  const [subSupplierId, setSubSupplierId] = useState('');
  const [subAmount, setSubAmount] = useState('');
  const [subProposal, setSubProposal] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, rRes, pRes, gRes, cRes, eRes, bRes] = await Promise.all([
        api<Summary>('/procurement/summary'),
        api<{ rfqs: RfqRow[] }>('/procurement/rfqs'),
        api<{ purchaseOrders: PoRow[] }>('/procurement/purchase-orders'),
        api<{ goodsReceipts: GrnRow[] }>('/procurement/goods-receipts'),
        api<{ contracts: ContractRow[] }>('/procurement/contracts'),
        api<{ evaluations: EvaluationRow[] }>('/procurement/evaluations'),
        api<{ biddings: BiddingRow[] }>('/procurement/biddings'),
      ]);
      setSummary(sRes);
      setRfqs(rRes.rfqs);
      setPos(pRes.purchaseOrders);
      setGrns(gRes.goodsReceipts);
      setContracts(cRes.contracts);
      setEvals(eRes.evaluations);
      setBiddings(bRes.biddings);
      if (sRes.suppliers.length > 0) {
        const firstSup = sRes.suppliers[0]!.id;
        setQuoteSupplierId((v) => v || firstSup);
        setPoSupplierId((v) => v || firstSup);
        setCSupplierId((v) => v || firstSup);
        setESupplierId((v) => v || firstSup);
        setSubSupplierId((v) => v || firstSup);
      }
      if (sRes.warehouses.length > 0) {
        setGrnWarehouseId((v) => v || sRes.warehouses[0]!.id);
      }
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitRfq(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/procurement/rfqs', {
        method: 'POST',
        body: {
          title: rfqTitle.trim(),
          responseDeadline: rfqDeadline,
          items: [{ description: rfqItemDesc.trim(), quantity: Number(rfqItemQty) || 1 }],
        },
      });
      toast('RFQ created', 'success');
      setRfqOpen(false);
      setRfqTitle('');
      setRfqItemDesc('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function submitQuote(e: FormEvent) {
    e.preventDefault();
    if (!quoteTarget) return;
    const kobo = parseNairaToKobo(quoteAmount);
    if (kobo === null) {
      toast('Enter a valid quote amount', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api(`/procurement/rfqs/${quoteTarget.id}/quotes`, {
        method: 'POST',
        body: {
          contactId: quoteSupplierId,
          quotedAmountKobo: kobo.toString(),
          validUntil: quoteValid,
        },
      });
      toast('Supplier quote logged', 'success');
      setQuoteTarget(null);
      setQuoteAmount('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function submitPo(e: FormEvent) {
    e.preventDefault();
    const unitKobo = parseNairaToKobo(poUnitPrice);
    if (unitKobo === null) {
      toast('Enter a valid unit price', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/procurement/purchase-orders', {
        method: 'POST',
        body: {
          contactId: poSupplierId,
          orderDate: today(),
          expectedDate: poExpectedDate,
          items: [
            {
              description: poItemDesc.trim(),
              orderedQty: Number(poItemQty) || 1,
              unitPriceKobo: unitKobo.toString(),
            },
          ],
        },
      });
      toast('Purchase Order issued', 'success');
      setPoOpen(false);
      setPoItemDesc('');
      setPoUnitPrice('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function submitGrn(e: FormEvent) {
    e.preventDefault();
    if (!grnTarget) return;
    const qty = Number(grnQty) || 0;
    setBusy(true);
    try {
      await api('/procurement/goods-receipts', {
        method: 'POST',
        body: {
          poId: grnTarget.id,
          warehouseId: grnWarehouseId,
          receivedDate: today(),
          items: [{ lineIdx: 0, receivedQty: qty, acceptedQty: qty, rejectedQty: 0 }],
        },
      });
      toast('Goods receipt posted', 'success');
      setGrnTarget(null);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function submitContract(e: FormEvent) {
    e.preventDefault();
    const valKobo = parseNairaToKobo(cValue);
    if (valKobo === null) {
      toast('Enter a valid contract value', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/procurement/contracts', {
        method: 'POST',
        body: {
          contactId: cSupplierId,
          title: cTitle.trim(),
          scope: cScope.trim(),
          valueKobo: valKobo.toString(),
          startDate: today(),
          endDate: '2027-12-31',
          ownerName: cOwner.trim(),
        },
      });
      toast('Supplier contract saved', 'success');
      setContractOpen(false);
      setCTitle('');
      setCScope('');
      setCValue('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function submitEvaluation(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/procurement/evaluations', {
        method: 'POST',
        body: {
          contactId: eSupplierId,
          evaluatorName: eEvaluator.trim(),
          criteriaScores: [
            { criterion: 'Quality & Delivery', weightPct: 100, score: Number(eScore) },
          ],
          recommendation: eRec.trim(),
          evaluatedAt: today(),
        },
      });
      toast('Vendor evaluation recorded', 'success');
      setEvalOpen(false);
      setEEvaluator('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function submitBidding(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/procurement/biddings', {
        method: 'POST',
        body: {
          title: bTitle.trim(),
          description: bDesc.trim(),
          deadline: '2026-12-31T17:00:00Z',
        },
      });
      toast('Sealed bidding opened for submissions', 'success');
      setBidOpen(false);
      setBTitle('');
      setBDesc('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function submitBidSubmission(e: FormEvent) {
    e.preventDefault();
    if (!subTarget) return;
    const amtKobo = parseNairaToKobo(subAmount);
    if (amtKobo === null) {
      toast('Enter a valid bid amount', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api(`/procurement/biddings/${subTarget.id}/submissions`, {
        method: 'POST',
        body: {
          contactId: subSupplierId,
          amountKobo: amtKobo.toString(),
          proposal: subProposal.trim(),
        },
      });
      toast('Sealed bid submission encrypted & stored', 'success');
      setSubTarget(null);
      setSubAmount('');
      setSubProposal('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function openBids(bid: BiddingRow) {
    setBusy(true);
    try {
      await api(`/procurement/biddings/${bid.id}/open`, { method: 'POST' });
      toast(`Unsealed bids for ${bid.bid_no}`, 'success');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function awardBid(bidId: string, contactId: string) {
    setBusy(true);
    try {
      await api(`/procurement/biddings/${bidId}/award`, {
        method: 'POST',
        body: { contactId },
      });
      toast('Tender awarded', 'success');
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
        title="Procurement Suite"
        sub="End-to-end RFQs, supplier quotes, purchase orders, goods receipts, contracts, vendor evaluations, and sealed bidding."
        actions={
          <div className="actions">
            <ExportRows
              label="Export POs"
              fileName="purchase-orders"
              rows={pos}
              columns={[
                { title: 'PO', value: (r) => r.po_no },
                { title: 'Supplier', value: (r) => r.supplier_name },
                { title: 'Ordered', value: (r) => r.order_date },
                { title: 'Expected', value: (r) => r.expected_date },
                { title: 'Lines', value: (r) => r.items.length },
                {
                  title: 'Ordered qty',
                  value: (r) => r.items.reduce((s, i) => s + i.orderedQty, 0),
                },
                {
                  title: 'Received qty',
                  value: (r) => r.items.reduce((s, i) => s + i.receivedQty, 0),
                },
                { title: 'Total', value: (r) => nairaCell(r.total_kobo) },
                { title: 'Status', value: (r) => r.status },
              ]}
            />
            <Link className="btn btn-secondary" href="/accounting/requisitions">
              Requisitions
            </Link>
            <Button onClick={() => setRfqOpen(true)}>New RFQ</Button>
            <Button variant="secondary" onClick={() => setPoOpen(true)}>
              New PO
            </Button>
          </div>
        }
      />

      {summary && (
        <div className="stats">
          <Stat icon="file-text" label="RFQs" value={String(summary.counts.rfqs)} />
          <Stat
            icon="shopping-cart"
            label="Purchase Orders"
            value={String(summary.counts.purchase_orders)}
          />
          <Stat icon="truck" label="Goods Receipts" value={String(summary.counts.goods_receipts)} />
          <Stat
            icon="file-check"
            label="Contracts & Bids"
            value={String(summary.counts.contracts + summary.counts.biddings)}
          />
        </div>
      )}

      <div
        className="segmented"
        role="tablist"
        aria-label="Procurement sections"
        style={{ marginBottom: 14 }}
      >
        {(
          [
            ['rfqs', 'RFQs & Quotes'],
            ['pos', 'Purchase Orders'],
            ['grns', 'Goods Receipts'],
            ['contracts', 'Contracts'],
            ['evaluations', 'Evaluations'],
            ['biddings', 'Sealed Bidding'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>

      {loading && <Skeleton lines={5} />}

      {!loading && tab === 'rfqs' && (
        <Card title="Requests for Quotation">
          {rfqs.length === 0 ? (
            <EmptyState title="No RFQs yet">Issue an RFQ to invite supplier quotations.</EmptyState>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              {rfqs.map((r) => (
                <div
                  key={r.id}
                  style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12 }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <div>
                      <code>{r.rfq_no}</code> · <strong>{r.title}</strong>
                      <div className="small muted">Deadline: {r.response_deadline}</div>
                    </div>
                    <div className="actions">
                      <StatusBadge status={r.status} />
                      <Button small variant="secondary" onClick={() => setQuoteTarget(r)}>
                        Record quote ({r.quotes.length})
                      </Button>
                    </div>
                  </div>
                  {r.quotes.length > 0 && (
                    <div style={{ marginTop: 8, display: 'grid', gap: 4 }}>
                      {r.quotes.map((q) => (
                        <div key={q.id} className="small" style={{ display: 'flex', gap: 10 }}>
                          <strong>{q.supplier_name}</strong>
                          <span>{formatNaira(q.quoted_amount_kobo)}</span>
                          <span className="muted">Valid until {q.valid_until}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {!loading && tab === 'pos' && (
        <Card title="Purchase Orders">
          {pos.length === 0 ? (
            <EmptyState title="No Purchase Orders">
              Create a PO above to begin receiving stock.
            </EmptyState>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>PO No</th>
                    <th>Supplier</th>
                    <th>Items / Receipt Progress</th>
                    <th className="num">Total</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {pos.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <code>{p.po_no}</code>
                      </td>
                      <td>
                        <strong>{p.supplier_name}</strong>
                      </td>
                      <td>
                        {p.items.map((l, idx) => (
                          <div key={idx} className="small">
                            {l.description}: {l.receivedQty}/{l.orderedQty}
                          </div>
                        ))}
                      </td>
                      <td className="num num-col">{formatNaira(p.total_kobo)}</td>
                      <td>
                        <StatusBadge status={p.status} />
                      </td>
                      <td>
                        {p.status !== 'completed' && p.status !== 'cancelled' && (
                          <Button
                            small
                            variant="secondary"
                            onClick={() => {
                              setGrnTarget(p);
                              const rem =
                                (p.items[0]?.orderedQty ?? 1) - (p.items[0]?.receivedQty ?? 0);
                              setGrnQty(String(Math.max(1, rem)));
                            }}
                          >
                            Receive Goods
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {!loading && tab === 'grns' && (
        <Card title="Goods Received Notes">
          {grns.length === 0 ? (
            <EmptyState title="No Goods Receipts">
              Receive against a Purchase Order to generate a GRN.
            </EmptyState>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>GRN No</th>
                    <th>PO No</th>
                    <th>Warehouse</th>
                    <th>Date</th>
                    <th>Accepted / Received</th>
                  </tr>
                </thead>
                <tbody>
                  {grns.map((g) => (
                    <tr key={g.id}>
                      <td>
                        <code>{g.grn_no}</code>
                      </td>
                      <td>{g.po_no}</td>
                      <td>{g.warehouse_name ?? '—'}</td>
                      <td>{g.received_date}</td>
                      <td>
                        {g.items.map((l, idx) => (
                          <div key={idx} className="small">
                            {l.description}: {l.acceptedQty}/{l.receivedQty} accepted
                          </div>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {!loading && tab === 'contracts' && (
        <Card title="Supplier Contracts">
          <div style={{ marginBottom: 12 }}>
            <Button small onClick={() => setContractOpen(true)}>
              Add contract
            </Button>
          </div>
          {contracts.length === 0 ? (
            <EmptyState title="No procurement contracts">
              Register active supplier agreements here.
            </EmptyState>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Ref</th>
                    <th>Title</th>
                    <th>Supplier</th>
                    <th className="num">Value</th>
                    <th>Term</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {contracts.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <code>{c.contract_no}</code>
                      </td>
                      <td>
                        <strong>{c.title}</strong>
                      </td>
                      <td>{c.supplier_name}</td>
                      <td className="num num-col">{formatNaira(c.value_kobo)}</td>
                      <td>
                        {c.start_date} → {c.end_date}
                      </td>
                      <td>
                        <StatusBadge status={c.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {!loading && tab === 'evaluations' && (
        <Card title="Vendor Evaluations">
          <div style={{ marginBottom: 12 }}>
            <Button small onClick={() => setEvalOpen(true)}>
              Score vendor
            </Button>
          </div>
          {evals.length === 0 ? (
            <EmptyState title="No evaluations recorded">
              Evaluate vendor performance against weighted criteria.
            </EmptyState>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Supplier</th>
                    <th>Evaluator</th>
                    <th className="num">Score</th>
                    <th>Recommendation</th>
                    <th>Date</th>
                  </tr>
                </thead>
                <tbody>
                  {evals.map((ev) => (
                    <tr key={ev.id}>
                      <td>
                        <strong>{ev.supplier_name}</strong>
                      </td>
                      <td>{ev.evaluator_name}</td>
                      <td className="num">
                        <strong>{ev.total_score}/100</strong>
                      </td>
                      <td>{ev.recommendation}</td>
                      <td>{ev.evaluated_at}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {!loading && tab === 'biddings' && (
        <Card title="Sealed Bidding & Tenders">
          <div style={{ marginBottom: 12 }}>
            <Button small onClick={() => setBidOpen(true)}>
              New sealed tender
            </Button>
          </div>
          {biddings.length === 0 ? (
            <EmptyState title="No sealed tenders">
              Create a sealed tender to keep supplier bids confidential until formal opening.
            </EmptyState>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              {biddings.map((b) => (
                <div
                  key={b.id}
                  style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12 }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <div>
                      <code>{b.bid_no}</code> · <strong>{b.title}</strong>
                      {b.awarded_supplier_name && (
                        <span style={{ marginInlineStart: 8 }}>
                          <Badge tone="success">Awarded: {b.awarded_supplier_name}</Badge>
                        </span>
                      )}
                      <div className="small muted">{b.description}</div>
                    </div>
                    <div className="actions">
                      <StatusBadge status={b.status} />
                      {(b.status === 'open' || b.status === 'draft') && (
                        <>
                          <Button small variant="secondary" onClick={() => setSubTarget(b)}>
                            Submit sealed bid
                          </Button>
                          <Button small disabled={busy} onClick={() => void openBids(b)}>
                            Open bids
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                  {b.submissions.length > 0 && (
                    <div style={{ marginTop: 10, display: 'grid', gap: 6 }}>
                      {b.submissions.map((s) => (
                        <div
                          key={s.id}
                          className="small"
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            borderTop: '1px solid var(--border)',
                            paddingTop: 6,
                          }}
                        >
                          <div>
                            <strong>{s.supplierName}</strong> —{' '}
                            {s.sealed ? (
                              <Badge tone="warning">Confidential until bid opening</Badge>
                            ) : (
                              <>
                                <strong>{s.amountKobo ? formatNaira(s.amountKobo) : '—'}</strong> ·{' '}
                                {s.proposal}
                              </>
                            )}
                          </div>
                          {!s.sealed && b.status === 'opened' && (
                            <Button
                              small
                              disabled={busy}
                              onClick={() => void awardBid(b.id, s.contactId)}
                            >
                              Award
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {}
      <Modal open={rfqOpen} onClose={() => setRfqOpen(false)} title="Create Request for Quotation">
        <form onSubmit={submitRfq} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="RFQ title"
            required
            value={rfqTitle}
            onChange={(e) => setRfqTitle(e.target.value)}
          />
          <TextField
            label="Response deadline"
            type="date"
            required
            value={rfqDeadline}
            onChange={(e) => setRfqDeadline(e.target.value)}
          />
          <TextField
            label="Requested item"
            required
            value={rfqItemDesc}
            onChange={(e) => setRfqItemDesc(e.target.value)}
          />
          <TextField
            label="Quantity"
            type="number"
            min="1"
            required
            value={rfqItemQty}
            onChange={(e) => setRfqItemQty(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setRfqOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Create RFQ
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(quoteTarget)}
        onClose={() => setQuoteTarget(null)}
        title={`Record quote · ${quoteTarget?.rfq_no ?? ''}`}
      >
        <form onSubmit={submitQuote} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Supplier"
            value={quoteSupplierId}
            onChange={(e) => setQuoteSupplierId(e.target.value)}
          >
            {(summary?.suppliers ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SelectField>
          <MoneyField
            label="Quoted Total"
            required
            value={quoteAmount}
            onChange={(e) => setQuoteAmount(e.target.value)}
          />
          <TextField
            label="Valid until"
            type="date"
            required
            value={quoteValid}
            onChange={(e) => setQuoteValid(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setQuoteTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save quote
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={poOpen} onClose={() => setPoOpen(false)} title="Issue Purchase Order">
        <form onSubmit={submitPo} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Supplier"
            value={poSupplierId}
            onChange={(e) => setPoSupplierId(e.target.value)}
          >
            {(summary?.suppliers ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Item description"
            required
            value={poItemDesc}
            onChange={(e) => setPoItemDesc(e.target.value)}
          />
          <div className="form-row">
            <TextField
              label="Quantity"
              type="number"
              min="1"
              required
              value={poItemQty}
              onChange={(e) => setPoItemQty(e.target.value)}
            />
            <MoneyField
              label="Unit Price"
              required
              value={poUnitPrice}
              onChange={(e) => setPoUnitPrice(e.target.value)}
            />
          </div>
          <TextField
            label="Expected delivery"
            type="date"
            required
            value={poExpectedDate}
            onChange={(e) => setPoExpectedDate(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setPoOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Issue PO
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(grnTarget)}
        onClose={() => setGrnTarget(null)}
        title={`Receive Goods · ${grnTarget?.po_no ?? ''}`}
      >
        <form onSubmit={submitGrn} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Warehouse"
            value={grnWarehouseId}
            onChange={(e) => setGrnWarehouseId(e.target.value)}
          >
            {(summary?.warehouses ?? []).map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </SelectField>
          <TextField
            label={`Quantity received for "${grnTarget?.items[0]?.description ?? ''}"`}
            type="number"
            min="1"
            required
            value={grnQty}
            onChange={(e) => setGrnQty(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setGrnTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Post GRN
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={contractOpen}
        onClose={() => setContractOpen(false)}
        title="Create Supplier Contract"
      >
        <form onSubmit={submitContract} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Supplier"
            value={cSupplierId}
            onChange={(e) => setCSupplierId(e.target.value)}
          >
            {(summary?.suppliers ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Contract title"
            required
            value={cTitle}
            onChange={(e) => setCTitle(e.target.value)}
          />
          <TextAreaField
            label="Scope"
            required
            rows={2}
            value={cScope}
            onChange={(e) => setCScope(e.target.value)}
          />
          <MoneyField
            label="Contract Value"
            required
            value={cValue}
            onChange={(e) => setCValue(e.target.value)}
          />
          <TextField
            label="Internal owner"
            required
            value={cOwner}
            onChange={(e) => setCOwner(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setContractOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save contract
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={evalOpen} onClose={() => setEvalOpen(false)} title="Evaluate Supplier">
        <form onSubmit={submitEvaluation} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Supplier"
            value={eSupplierId}
            onChange={(e) => setESupplierId(e.target.value)}
          >
            {(summary?.suppliers ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Evaluator name"
            required
            value={eEvaluator}
            onChange={(e) => setEEvaluator(e.target.value)}
          />
          <TextField
            label="Score (0-100)"
            type="number"
            min="0"
            max="100"
            required
            value={eScore}
            onChange={(e) => setEScore(e.target.value)}
          />
          <TextField
            label="Recommendation"
            required
            value={eRec}
            onChange={(e) => setERec(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setEvalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save evaluation
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={bidOpen} onClose={() => setBidOpen(false)} title="Create Sealed Tender">
        <form onSubmit={submitBidding} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="Tender title"
            required
            value={bTitle}
            onChange={(e) => setBTitle(e.target.value)}
          />
          <TextAreaField
            label="Specification & requirements"
            required
            rows={3}
            value={bDesc}
            onChange={(e) => setBDesc(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setBidOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Publish sealed tender
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(subTarget)}
        onClose={() => setSubTarget(null)}
        title={`Submit sealed bid · ${subTarget?.bid_no ?? ''}`}
      >
        <form onSubmit={submitBidSubmission} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Supplier"
            value={subSupplierId}
            onChange={(e) => setSubSupplierId(e.target.value)}
          >
            {(summary?.suppliers ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SelectField>
          <MoneyField
            label="Bid Amount (remains sealed until opening)"
            required
            value={subAmount}
            onChange={(e) => setSubAmount(e.target.value)}
          />
          <TextAreaField
            label="Technical / commercial proposal"
            required
            rows={3}
            value={subProposal}
            onChange={(e) => setSubProposal(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setSubTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Submit sealed bid
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
