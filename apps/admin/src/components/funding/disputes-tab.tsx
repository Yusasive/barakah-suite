'use client';
import {
  Button,
  Card,
  EmptyState,
  Modal,
  RowActions,
  SelectField,
  Skeleton,
  StatusBadge,
  TextAreaField,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { PAGE_SIZE, Pager } from '@/components/console';
import { act, get } from '@/lib/api';
import { type AdminDispute, DISPUTE_CATEGORY_LABELS } from '@/lib/funding-admin';
import { loadError, type OnError, useFundingAction } from './shared';

const FILTERS = ['all', 'open', 'under_review', 'upheld', 'rejected'] as const;
type Outcome = 'under_review' | 'upheld' | 'rejected';

/** Disputes businesses raise about their repayment or compliance records (ADM-07). */
export function DisputesTab({ onError }: { onError: OnError }) {
  const { busyId, run } = useFundingAction();
  const [rows, setRows] = useState<AdminDispute[] | null>(null);
  const [total, setTotal] = useState<number>();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [offset, setOffset] = useState(0);
  const [target, setTarget] = useState<AdminDispute | null>(null);
  const [outcome, setOutcome] = useState<Outcome>('upheld');
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await get<{ disputes: AdminDispute[]; total: number }>(
        `/admin/funding/disputes?status=${filter}&limit=${PAGE_SIZE}&offset=${offset}`,
      );
      setRows(r.disputes);
      setTotal(r.total);
      onError(null);
    } catch (e) {
      onError(loadError(e));
    }
  }, [filter, offset, onError]);
  useEffect(() => {
    void load();
  }, [load]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!target) return;
    const d = target;
    const ok = await run(
      d.id,
      () =>
        act('POST', `/admin/funding/disputes/${d.id}/resolve`, {
          status: outcome,
          resolutionNote: note,
        }),
      { message: `Dispute marked ${outcome.replace(/_/g, ' ')}` },
    );
    if (ok) {
      setTarget(null);
      setNote('');
      await load();
    }
  };

  return (
    <>
      <Card>
        <div className="card-head">
          <div>
            <h2>Compliance &amp; Repayment Disputes</h2>
            <p className="small muted">Investigate customer-submitted AFCR record disputes.</p>
          </div>
          <div className="segmented">
            {FILTERS.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={filter === s}
                onClick={() => {
                  setFilter(s);
                  setOffset(0);
                }}
              >
                {s.replace(/_/g, ' ')}
              </button>
            ))}
          </div>
        </div>

        {!rows ? (
          <Skeleton />
        ) : rows.length === 0 ? (
          <EmptyState icon="shield-check" title="No financing disputes">
            Disputes raised by businesses on repayments or compliance flags appear here.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Category &amp; Facility</th>
                  <th>Description</th>
                  <th>Status</th>
                  <th className="num-col">Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <strong>{d.companyName}</strong>
                    </td>
                    <td>
                      <div>{DISPUTE_CATEGORY_LABELS[d.category]}</div>
                      <div className="small muted">{d.facilityRef ?? 'General'}</div>
                    </td>
                    <td>
                      <div>{d.description}</div>
                      {d.evidenceReference && (
                        <div className="small muted">Evidence: {d.evidenceReference}</div>
                      )}
                    </td>
                    <td>
                      <StatusBadge status={d.status} />
                    </td>
                    <td className="num-col">
                      <RowActions
                        title={d.facilityRef ?? d.companyName}
                        sub={d.companyName}
                        actions={[
                          {
                            label: 'Resolve',
                            onSelect: () => {
                              setTarget(d);
                              setOutcome('upheld');
                              setNote(d.resolutionNote ?? '');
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
        <Pager total={total} offset={offset} onChange={setOffset} noun="disputes" />
      </Card>

      <Modal
        open={Boolean(target)}
        onClose={() => setTarget(null)}
        title="Resolve Financing Dispute"
      >
        <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
          <SelectField
            label="Outcome"
            value={outcome}
            onChange={(e) => setOutcome(e.target.value as Outcome)}
          >
            <option value="under_review">Under review</option>
            <option value="upheld">Upheld (correction needed)</option>
            <option value="rejected">Rejected (record confirmed accurate)</option>
          </SelectField>
          <TextAreaField
            label="Resolution note"
            required
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === target?.id}>
              Save resolution
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
