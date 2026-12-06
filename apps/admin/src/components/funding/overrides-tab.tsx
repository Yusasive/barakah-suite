'use client';
import {
  Button,
  Card,
  EmptyState,
  Modal,
  SelectField,
  Skeleton,
  StatusBadge,
  TextAreaField,
  TextField,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { PAGE_SIZE, Pager } from '@/components/console';
import { act, get } from '@/lib/api';
import {
  type AdminAdjustment,
  AFCR_ADJUSTMENT_TYPE_LABELS,
  AFCR_ADJUSTMENT_TYPES,
  type AfcrAdjustmentType,
} from '@/lib/funding-admin';
import { loadError, type OnError, useCompanies, useFundingAction } from './shared';

/** Manual AFCR overrides under four-eyes control: one super admin asks, a second decides (ADM-07). */
export function OverridesTab({ onError }: { onError: OnError }) {
  const { busyId, run } = useFundingAction();
  const companies = useCompanies();
  const [rows, setRows] = useState<AdminAdjustment[] | null>(null);
  const [total, setTotal] = useState<number>();
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState(false);
  const [tenantId, setTenantId] = useState('');
  const [type, setType] = useState<AfcrAdjustmentType>('waive_recovery');
  const [deduction, setDeduction] = useState('0');
  const [expiresAt, setExpiresAt] = useState('');
  const [facilityId, setFacilityId] = useState('');
  const [evidence, setEvidence] = useState('');
  const [reason, setReason] = useState('');
  const [decide, setDecide] = useState<{
    adj: AdminAdjustment;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [decideNote, setDecideNote] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await get<{ adjustments: AdminAdjustment[]; total: number }>(
        `/admin/funding/adjustments?status=all&limit=${PAGE_SIZE}&offset=${offset}`,
      );
      setRows(r.adjustments);
      setTotal(r.total);
      onError(null);
    } catch (e) {
      onError(loadError(e));
    }
  }, [offset, onError]);
  useEffect(() => {
    void load();
  }, [load]);

  const submitRequest = async (e: FormEvent) => {
    e.preventDefault();
    const payload: Record<string, unknown> = {};
    if (type === 'override_deduction') {
      payload.deduction = Number.parseFloat(deduction);
      if (expiresAt) payload.expiresAt = expiresAt;
    }
    if (type === 'clear_default') payload.facilityId = facilityId;
    const ok = await run(
      'adj',
      () =>
        act('POST', '/admin/funding/adjustments', {
          tenantId,
          adjustmentType: type,
          reason,
          evidenceReference: evidence,
          payload,
        }),
      { message: 'Adjustment requested — awaiting secondary super-admin approval' },
    );
    if (ok) {
      setOpen(false);
      setReason('');
      setEvidence('');
      await load();
    }
  };

  const submitDecision = async (e: FormEvent) => {
    e.preventDefault();
    if (!decide) return;
    const d = decide;
    const ok = await run(
      d.adj.id,
      () =>
        act('POST', `/admin/funding/adjustments/${d.adj.id}/decide`, {
          decision: d.decision,
          decisionNote: decideNote.trim() || undefined,
        }),
      {
        message:
          d.decision === 'approved'
            ? 'Manual adjustment approved and BAI recalculated'
            : 'Manual adjustment rejected',
      },
    );
    if (ok) {
      setDecide(null);
      setDecideNote('');
      await load();
    }
  };

  return (
    <>
      <Card>
        <div className="card-head">
          <div>
            <h2>Manual AFCR Overrides (Four-Eyes Control)</h2>
            <p className="small muted">
              Every manual override requires documented evidence and approval by a second Super
              Admin.
            </p>
          </div>
          <Button
            onClick={() => {
              setTenantId(companies[0]?.id ?? '');
              setOpen(true);
            }}
          >
            Request manual adjustment
          </Button>
        </div>

        {!rows ? (
          <Skeleton />
        ) : rows.length === 0 ? (
          <EmptyState icon="check-check" title="No manual AFCR overrides">
            Any manual compliance flag, recovery waiver, or deduction override will appear here with
            its full approval trail.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Adjustment</th>
                  <th>Evidence &amp; Reason</th>
                  <th>Requested by</th>
                  <th>Status</th>
                  <th className="num-col">Decision</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <strong>{a.companyName}</strong>
                    </td>
                    <td>{AFCR_ADJUSTMENT_TYPE_LABELS[a.adjustmentType]}</td>
                    <td>
                      <div className="small muted">Evidence: {a.evidenceReference}</div>
                      <div className="small">{a.reason}</div>
                    </td>
                    <td>{a.requestedBy}</td>
                    <td>
                      <StatusBadge status={a.status} />
                    </td>
                    <td className="num-col">
                      <div className="actions" style={{ justifyContent: 'flex-end' }}>
                        {a.canDecide ? (
                          <>
                            <Button
                              small
                              onClick={() => {
                                setDecide({ adj: a, decision: 'approved' });
                                setDecideNote('');
                              }}
                            >
                              Approve
                            </Button>
                            <Button
                              small
                              variant="danger"
                              onClick={() => {
                                setDecide({ adj: a, decision: 'rejected' });
                                setDecideNote('');
                              }}
                            >
                              Reject
                            </Button>
                          </>
                        ) : a.status === 'pending' && a.mine ? (
                          <span className="small muted">Needs a second super admin</span>
                        ) : (
                          <span className="small muted">{a.decidedBy ?? '—'}</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager total={total} offset={offset} onChange={setOffset} noun="overrides" />
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Request Manual AFCR Adjustment">
        <form onSubmit={submitRequest} style={{ display: 'grid', gap: 14 }}>
          <SelectField
            label="Company"
            required
            value={tenantId}
            onChange={(e) => setTenantId(e.target.value)}
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Adjustment type"
            value={type}
            onChange={(e) => setType(e.target.value as AfcrAdjustmentType)}
          >
            {AFCR_ADJUSTMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {AFCR_ADJUSTMENT_TYPE_LABELS[t]}
              </option>
            ))}
          </SelectField>
          {type === 'override_deduction' && (
            <div className="form-row">
              <TextField
                label="Override deduction (0-100)"
                type="number"
                min={0}
                max={100}
                required
                value={deduction}
                onChange={(e) => setDeduction(e.target.value)}
              />
              <TextField
                label="Expiry date (optional)"
                type="date"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
              />
            </div>
          )}
          {type === 'clear_default' && (
            <TextField
              label="Defaulted facility ID"
              required
              value={facilityId}
              onChange={(e) => setFacilityId(e.target.value)}
              placeholder="UUID of defaulted facility"
            />
          )}
          <TextField
            label="Documented evidence reference"
            required
            value={evidence}
            onChange={(e) => setEvidence(e.target.value)}
            placeholder="e.g. PARTNER-CLEARANCE-2026-14"
          />
          <TextAreaField
            label="Justification"
            required
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === 'adj'}>
              Submit for secondary approval
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(decide)}
        onClose={() => setDecide(null)}
        title={
          decide?.decision === 'approved'
            ? 'Approve Manual AFCR Adjustment'
            : 'Reject Manual AFCR Adjustment'
        }
      >
        <form onSubmit={submitDecision} style={{ display: 'grid', gap: 14 }}>
          <p className="small">
            {decide
              ? `${AFCR_ADJUSTMENT_TYPE_LABELS[decide.adj.adjustmentType]} for ${decide.adj.companyName}`
              : ''}
          </p>
          <TextAreaField
            label="Decision note (optional)"
            rows={3}
            value={decideNote}
            onChange={(e) => setDecideNote(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setDecide(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={decide?.decision === 'rejected' ? 'danger' : 'primary'}
              loading={busyId === decide?.adj.id}
            >
              Confirm {decide?.decision}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
