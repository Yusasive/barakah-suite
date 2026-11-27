'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  Modal,
  PageHead,
  SelectField,
  Skeleton,
  Stat,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, Fragment, useEffect, useState } from 'react';
import { Attachments } from '@/components/attachments';
import { StepTrail } from '@/components/list-kit';
import { api } from '@/lib/api';
import { lagosToday, showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import {
  type Appraisal,
  APPRAISAL_STAGE_TONE,
  type Kpi,
  kpiFigure,
  RECOMMENDATION_LABEL,
  type Rating,
} from '@/lib/talent-types';
import { useSubmit } from '@/lib/use-submit';
import { PlanList } from '@/components/plan-list';

const RATING_TEXT: Record<number, string> = {
  5: '5: Outstanding',
  4: '4: Very good',
  3: '3: Good',
  2: '2: Fair',
  1: '1: Poor',
};
const ACTION_LABEL: Record<string, string> = {
  started: 'Appraisal started',
  submit: 'Submitted',
  return: 'Returned for clarification',
  approve: 'Approved',
  acknowledge: 'Acknowledged',
  reviewer_changed: 'Reviewer changed',
};

/**
 * One appraisal, for whoever opens it: the employee completes their self-appraisal and later acknowledges the result, the line
 * manager rates and comments, HR and the final approver approve or send it back. The two assessments sit side by side.
 */
export function AppraisalView({ id }: { id: string }) {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useApi<Appraisal>(`/hr/performance/appraisals/${id}`);
  const save = useSubmit();
  const act = useSubmit();
  const [selfR, setSelfR] = useState<Record<string, Rating>>({});
  const [summary, setSummary] = useState({
    achievements: '',
    challenges: '',
    improvementAreas: '',
    trainingRequests: '',
  });
  const [mgrR, setMgrR] = useState<Record<string, Rating>>({});
  const [mgrComments, setMgrComments] = useState('');
  const [mgrRec, setMgrRec] = useState('');
  const [comment, setComment] = useState('');
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [verify, setVerify] = useState<Kpi | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  const [recOpen, setRecOpen] = useState(false);
  const d = q.data;
  useEffect(() => {
    if (!d || loadedFor === `${d.id}:${d.stage}`) return;
    setLoadedFor(`${d.id}:${d.stage}`);
    setSelfR(d.self?.ratings ?? {});
    setSummary({
      achievements: d.self?.summary.achievements ?? '',
      challenges: d.self?.summary.challenges ?? '',
      improvementAreas: d.self?.summary.improvementAreas ?? '',
      trainingRequests: d.self?.summary.trainingRequests ?? '',
    });
    setMgrR(d.manager?.ratings ?? {});
    setMgrComments(d.manager?.comments ?? '');
    setMgrRec(d.manager?.recommendation ?? '');
  }, [d, loadedFor]);

  if (q.isPending) return <Skeleton lines={8} />;
  if (q.isError)
    return (
      <Alert tone="danger">
        {q.error.status === 404 ? 'That appraisal was not found.' : q.error.message}
      </Alert>
    );
  const a = q.data;
  const steps = [
    'Self-appraisal',
    'Line manager',
    ...(a.cycle.flow.hrReview ? ['HR'] : []),
    ...(a.cycle.flow.finalApprover ? ['Final approver'] : []),
    ...(a.cycle.flow.acknowledgement ? ['Employee acknowledges'] : []),
    'Completed',
  ];
  const at = (() => {
    const order = [
      'self_review',
      'manager_review',
      ...(a.cycle.flow.hrReview ? ['hr_review'] : []),
      ...(a.cycle.flow.finalApprover ? ['final_approval'] : []),
      ...(a.cycle.flow.acknowledgement ? ['acknowledgement'] : []),
      'completed',
    ];
    return order.indexOf(a.stage);
  })();
  const refresh = () => qc.invalidateQueries();

  const saveSelf = () =>
    void save.run(async () => {
      await api(`/hr/performance/appraisals/${id}/self`, {
        method: 'PUT',
        body: {
          ratings: selfR,
          achievements: summary.achievements.trim() || null,
          challenges: summary.challenges.trim() || null,
          improvementAreas: summary.improvementAreas.trim() || null,
          trainingRequests: summary.trainingRequests.trim() || null,
        },
      });
      await refresh();
      toast('Saved');
    });
  const saveManager = () =>
    void save.run(async () => {
      await api(`/hr/performance/appraisals/${id}/manager`, {
        method: 'PUT',
        body: {
          ratings: mgrR,
          comments: mgrComments.trim() || null,
          recommendation: mgrRec.trim() || null,
        },
      });
      await refresh();
      toast('Saved');
    });
  const doAction = (action: string) =>
    void act.run(async () => {
      // what is on the screen is saved first, so nothing typed is lost when the appraisal moves on
      if (a.can.editSelf)
        await api(`/hr/performance/appraisals/${id}/self`, {
          method: 'PUT',
          body: {
            ratings: selfR,
            achievements: summary.achievements.trim() || null,
            challenges: summary.challenges.trim() || null,
            improvementAreas: summary.improvementAreas.trim() || null,
            trainingRequests: summary.trainingRequests.trim() || null,
          },
        });
      if (a.can.editManager)
        await api(`/hr/performance/appraisals/${id}/manager`, {
          method: 'PUT',
          body: {
            ratings: mgrR,
            comments: mgrComments.trim() || null,
            recommendation: mgrRec.trim() || null,
          },
        });
      await api(`/hr/performance/appraisals/${id}/actions`, {
        method: 'POST',
        body: { action, ...(comment.trim() ? { comment: comment.trim() } : {}) },
      });
      setComment('');
      await refresh();
      toast(
        action === 'acknowledge'
          ? 'Thank you. Your appraisal is complete.'
          : action === 'return'
            ? 'Sent back for clarification'
            : action === 'approve'
              ? 'Approved'
              : 'Submitted',
      );
    });

  const ratingCell = (
    value: Rating | undefined,
    editable: boolean,
    set: (r: Rating) => void,
    label: string,
  ) =>
    editable ? (
      <div className="rating-edit">
        <select
          className="select"
          aria-label={`${label} rating`}
          value={value?.rating ?? ''}
          onChange={(e) =>
            set({
              rating: e.target.value ? Number(e.target.value) : null,
              comment: value?.comment ?? null,
            })
          }
        >
          <option value="">Not rated</option>
          {[5, 4, 3, 2, 1].map((n) => (
            <option key={n} value={n}>
              {RATING_TEXT[n]}
            </option>
          ))}
        </select>
        <input
          className="input"
          aria-label={`${label} comment`}
          placeholder="Comment (optional)"
          value={value?.comment ?? ''}
          onChange={(e) => set({ rating: value?.rating ?? null, comment: e.target.value || null })}
        />
      </div>
    ) : value?.rating ? (
      <>
        <strong>{RATING_TEXT[value.rating]}</strong>
        {value.comment && <span className="muted small block-line">{value.comment}</span>}
      </>
    ) : (
      <span className="muted">—</span>
    );

  return (
    <>
      <PageHead
        title={`${a.employee.name}: ${a.cycle.name}`}
        sub={[
          a.employee.staffNo,
          a.employee.designation,
          a.employee.department,
          a.reviewer ? `Reviewer: ${a.reviewer.name}` : 'No line manager assigned',
        ]
          .filter(Boolean)
          .join(' · ')}
      />
      <StepTrail steps={steps} at={at} label="Where this appraisal is" />
      {a.returned && a.stage === 'self_review' && a.seat.self && (
        <Alert tone="warning">
          Your manager sent this back for clarification. See the history below, update it and submit
          again.
        </Alert>
      )}
      {a.overdue && (
        <Alert tone="danger">
          This appraisal is past its deadline of {showDate(a.cycle.deadline)}.
        </Alert>
      )}
      {save.message && <Alert tone="danger">{save.message}</Alert>}
      {act.message && <Alert tone="danger">{act.message}</Alert>}

      {a.score !== null && (
        <div className="stats">
          <Stat label="Overall score" value={`${a.score}%`} hint={a.rating ?? undefined} />
          <Stat
            label="KPIs"
            value={a.breakdown?.kpi === null || !a.breakdown ? '—' : `${a.breakdown.kpi}%`}
            hint={`${a.kpiWeight}% of the score`}
          />
          <Stat
            label="Assessment"
            value={
              a.breakdown?.criteria === null || !a.breakdown ? '—' : `${a.breakdown.criteria}%`
            }
            hint={`${100 - a.kpiWeight}% of the score`}
          />
        </div>
      )}

      <Card>
        <h2>KPIs</h2>
        {a.kpis.length === 0 ? (
          <p className="muted">No KPIs were set for this cycle.</p>
        ) : (
          <div className="table-wrap">
            <table className="table compact">
              <caption className="visually-hidden">KPIs</caption>
              <thead>
                <tr>
                  <th>KPI</th>
                  <th className="num-col">Weight</th>
                  <th className="num-col">Target</th>
                  <th className="num-col">Reported</th>
                  <th className="num-col">Verified</th>
                  <th className="num-col">Achieved</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {a.kpis.map((k) => (
                  <Fragment key={k.id}>
                    <tr>
                      <td>
                        <strong>{k.name}</strong>
                        {k.description && (
                          <span className="muted small block-line">{k.description}</span>
                        )}
                        {k.employeeComment && (
                          <span className="small block-line">Employee: {k.employeeComment}</span>
                        )}
                        {k.supervisorComment && (
                          <span className="small block-line">
                            Supervisor: {k.supervisorComment}
                          </span>
                        )}
                      </td>
                      <td className="num-col">{k.weight}%</td>
                      <td className="num-col">
                        {k.kind === 'milestone' ? 'Done' : kpiFigure(k.target, k.unit)}
                      </td>
                      <td className="num-col">
                        {k.kind === 'milestone'
                          ? k.actual === null
                            ? '—'
                            : k.actual >= 1
                              ? 'Done'
                              : 'Not yet'
                          : kpiFigure(k.actual, k.unit)}
                      </td>
                      <td className="num-col">
                        {k.verifiedActual === null ? '—' : kpiFigure(k.verifiedActual, k.unit)}
                      </td>
                      <td className="num-col">
                        {k.achievement === null ? '—' : <strong>{k.achievement}%</strong>}
                      </td>
                      <td className="num-col">
                        {a.can.editManager && (
                          <Button small variant="ghost" onClick={() => setVerify(k)}>
                            Verify
                          </Button>
                        )}
                      </td>
                    </tr>
                    <tr className="kpi-evidence">
                      <td colSpan={7}>
                        <Attachments
                          type="appraisal_kpi"
                          id={k.id}
                          canAdd={a.can.editSelf}
                          title="Evidence"
                        />
                      </td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {a.can.editSelf && (
          <p className="muted small">
            Record what you achieved on each KPI from My HR, and add evidence here.
          </p>
        )}
      </Card>

      {a.criteria.length > 0 && (
        <Card>
          <h2>Assessment</h2>
          <div className="table-wrap">
            <table className="table compact appraisal-compare">
              <caption className="visually-hidden">
                Self-assessment and line manager assessment
              </caption>
              <thead>
                <tr>
                  <th>Criterion</th>
                  <th className="num-col">Weight</th>
                  <th>Self-assessment</th>
                  <th>Line manager</th>
                </tr>
              </thead>
              <tbody>
                {a.criteria.map((c) => (
                  <tr key={c.key}>
                    <td>
                      <strong>{c.name}</strong>
                      {c.description && (
                        <span className="muted small block-line">{c.description}</span>
                      )}
                    </td>
                    <td className="num-col">{c.weight}%</td>
                    <td>
                      {a.self ? (
                        ratingCell(
                          selfR[c.key],
                          a.can.editSelf,
                          (r) => setSelfR((x) => ({ ...x, [c.key]: r })),
                          `Self ${c.name}`,
                        )
                      ) : (
                        <span className="muted">Not yet shared</span>
                      )}
                    </td>
                    <td>
                      {a.manager ? (
                        ratingCell(
                          mgrR[c.key],
                          a.can.editManager,
                          (r) => setMgrR((x) => ({ ...x, [c.key]: r })),
                          `Manager ${c.name}`,
                        )
                      ) : (
                        <span className="muted">Shown when the result is ready</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {a.self && (
        <Card>
          <h2>Self-appraisal</h2>
          {a.can.editSelf ? (
            <div className="form-grid">
              {(
                [
                  ['achievements', 'Achievements this period'],
                  ['challenges', 'Challenges you faced'],
                  ['improvementAreas', 'Areas you would like to improve'],
                  ['trainingRequests', 'Training or development you would like'],
                ] as const
              ).map(([k, label]) => (
                <div className="full" key={k}>
                  <TextAreaField
                    label={label}
                    rows={3}
                    value={summary[k]}
                    onChange={(e) => setSummary((s) => ({ ...s, [k]: e.target.value }))}
                  />
                </div>
              ))}
              <div className="full">
                <Button variant="secondary" loading={save.pending} onClick={saveSelf}>
                  Save draft
                </Button>
              </div>
            </div>
          ) : (
            <dl className="kv compact">
              <dt>Achievements</dt>
              <dd>{a.self.summary.achievements || '—'}</dd>
              <dt>Challenges</dt>
              <dd>{a.self.summary.challenges || '—'}</dd>
              <dt>Areas to improve</dt>
              <dd>{a.self.summary.improvementAreas || '—'}</dd>
              <dt>Training requested</dt>
              <dd>{a.self.summary.trainingRequests || '—'}</dd>
            </dl>
          )}
        </Card>
      )}

      {a.manager &&
        (a.can.editManager ||
          a.manager.comments ||
          a.manager.recommendation ||
          a.hrComments ||
          a.finalComments) && (
          <Card>
            <h2>Line manager’s comments</h2>
            {a.can.editManager ? (
              <div className="form-grid">
                <div className="full">
                  <TextAreaField
                    label="Comments"
                    rows={4}
                    value={mgrComments}
                    onChange={(e) => setMgrComments(e.target.value)}
                  />
                </div>
                <div className="full">
                  <TextAreaField
                    label="Recommendations"
                    rows={3}
                    value={mgrRec}
                    onChange={(e) => setMgrRec(e.target.value)}
                    hint="For example: ready for more responsibility; would benefit from Excel training."
                  />
                </div>
                <div className="full">
                  <Button variant="secondary" loading={save.pending} onClick={saveManager}>
                    Save draft
                  </Button>
                </div>
              </div>
            ) : (
              <dl className="kv compact">
                <dt>Comments</dt>
                <dd>{a.manager.comments || '—'}</dd>
                <dt>Recommendations</dt>
                <dd>{a.manager.recommendation || '—'}</dd>
                {a.hrComments && (
                  <>
                    <dt>HR</dt>
                    <dd>{a.hrComments}</dd>
                  </>
                )}
                {a.finalComments && (
                  <>
                    <dt>Final approver</dt>
                    <dd>{a.finalComments}</dd>
                  </>
                )}
              </dl>
            )}
          </Card>
        )}

      {a.can.actions.length > 0 && (
        <Card>
          <h2>{a.can.actions.includes('acknowledge') ? 'Acknowledge your result' : 'Next step'}</h2>
          <TextAreaField
            label={
              a.can.actions.includes('return')
                ? 'Comment (needed when sending back)'
                : 'Comment (optional)'
            }
            rows={3}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          <div className="form-actions">
            {a.can.actions.includes('return') && (
              <Button variant="ghost" loading={act.pending} onClick={() => doAction('return')}>
                Send back for clarification
              </Button>
            )}
            {a.can.actions.includes('submit') && (
              <Button loading={act.pending} onClick={() => doAction('submit')}>
                Submit to {a.nextStageLabel?.toLowerCase()}
              </Button>
            )}
            {a.can.actions.includes('approve') && (
              <Button loading={act.pending} onClick={() => doAction('approve')}>
                Approve
              </Button>
            )}
            {a.can.actions.includes('acknowledge') && (
              <Button loading={act.pending} onClick={() => doAction('acknowledge')}>
                I have seen my appraisal
              </Button>
            )}
          </div>
        </Card>
      )}

      {a.can.setReviewer && <ReviewerCard appraisal={a} />}

      {(a.plans.length > 0 || a.can.plan) && (
        <Card>
          <div className="card-head">
            <h2>Improvement and development plans</h2>
            {a.can.plan && (
              <Button small variant="secondary" onClick={() => setPlanOpen(true)}>
                New plan
              </Button>
            )}
          </div>
          {a.plans.length ? <PlanList plans={a.plans} /> : <p className="muted">None yet.</p>}
        </Card>
      )}

      {(a.recommendations.length > 0 || a.can.recommend) && (
        <Card>
          <div className="card-head">
            <h2>Recommendations</h2>
            {a.can.recommend && (
              <Button small variant="secondary" onClick={() => setRecOpen(true)}>
                Recommend
              </Button>
            )}
          </div>
          {a.recommendations.length === 0 ? (
            <p className="muted">
              None yet. Recommendations are decided by HR and never change pay or the employee
              record on their own.
            </p>
          ) : (
            <ul className="todo-list">
              {a.recommendations.map((r) => (
                <li key={r.id}>
                  <strong>{RECOMMENDATION_LABEL[r.kind] ?? r.kind}</strong>: {r.details}{' '}
                  <Badge
                    tone={
                      r.status === 'approved'
                        ? 'success'
                        : r.status === 'rejected'
                          ? 'danger'
                          : 'warning'
                    }
                  >
                    {r.status}
                  </Badge>
                  <span className="muted small">
                    {' '}
                    by {r.proposedBy ?? '—'}
                    {r.decidedBy ? `; decided by ${r.decidedBy}` : ''}
                    {r.decisionNote ? `: ${r.decisionNote}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <Card>
        <h2>History</h2>
        <ol className="timeline">
          {a.history.map((h, i) => (
            <li key={i}>
              <strong>{ACTION_LABEL[h.action] ?? h.action}</strong>
              {h.to && (
                <Badge
                  tone={
                    APPRAISAL_STAGE_TONE[h.to as keyof typeof APPRAISAL_STAGE_TONE] ?? 'neutral'
                  }
                >
                  {h.to.replace('_', ' ')}
                </Badge>
              )}
              <span className="muted small">
                {' '}
                {new Date(h.at).toLocaleString('en-NG', {
                  timeZone: 'Africa/Lagos',
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
                {h.by ? ` · ${h.by}` : ''}
              </span>
              {h.comment && <p className="small">{h.comment}</p>}
            </li>
          ))}
        </ol>
      </Card>

      <VerifyModal kpi={verify} onClose={() => setVerify(null)} />
      <PlanModal
        open={planOpen}
        onClose={() => setPlanOpen(false)}
        employeeId={a.employee.id}
        appraisalId={a.id}
      />
      <RecommendModal open={recOpen} onClose={() => setRecOpen(false)} appraisalId={a.id} />
      {!can('hr:self:read') && null}
    </>
  );
}

function ReviewerCard({ appraisal }: { appraisal: Appraisal }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const s = useSubmit();
  const members = useApi<{ people: Array<{ userId: string; name: string }> }>(
    '/hr/performance/team',
    undefined,
    {
      enabled: can('hr:self:read'),
    },
  );
  const [who, setWho] = useState(appraisal.reviewer?.id ?? '');
  if (!members.data) return null;
  return (
    <Card>
      <h2>Reviewer</h2>
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <div className="toolbar">
        <SelectField
          label="Line manager reviewing this appraisal"
          value={who}
          onChange={(e) => setWho(e.target.value)}
        >
          <option value="">Nobody (HR reviews it)</option>
          {members.data.people
            .filter((m) => m.userId !== appraisal.employee.id)
            .map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name}
              </option>
            ))}
        </SelectField>
        <Button
          variant="secondary"
          loading={s.pending}
          disabled={who === (appraisal.reviewer?.id ?? '')}
          onClick={() =>
            void s.run(async () => {
              await api(`/hr/performance/appraisals/${appraisal.id}/reviewer`, {
                method: 'PUT',
                body: { reviewerUserId: who || null },
              });
              await qc.invalidateQueries();
              toast('Reviewer changed');
            })
          }
        >
          Change reviewer
        </Button>
      </div>
    </Card>
  );
}

function VerifyModal({ kpi, onClose }: { kpi: Kpi | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const s = useSubmit();
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [seen, setSeen] = useState<string | null>(null);
  if (kpi && seen !== kpi.id) {
    setSeen(kpi.id);
    setValue(kpi.verifiedActual === null ? '' : String(kpi.verifiedActual));
    setNote(kpi.supervisorComment ?? '');
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!kpi) return;
    void s.run(async () => {
      await api(`/hr/performance/kpis/${kpi.id}`, {
        method: 'PATCH',
        body: {
          verifiedActual: value.trim() ? Number(value.replace(/,/g, '')) : null,
          supervisorComment: note.trim() || null,
        },
      });
      await qc.invalidateQueries();
      toast('KPI verified');
      onClose();
    });
  };
  return (
    <Modal open={kpi !== null} onClose={onClose} title={kpi ? `Verify: ${kpi.name}` : 'Verify'}>
      {kpi && (
        <form onSubmit={submit}>
          {s.message && <Alert tone="danger">{s.message}</Alert>}
          <p className="muted small">
            The employee reported {kpiFigure(kpi.actual, kpi.unit)} against{' '}
            {kpiFigure(kpi.target, kpi.unit)}. Enter the figure you confirm, or leave it blank to
            accept theirs.
          </p>
          <div className="form-grid">
            <TextField
              label="Verified figure"
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
            <div className="full">
              <TextAreaField
                label="Supervisor’s comment"
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export function PlanModal({
  open,
  onClose,
  employeeId,
  appraisalId,
}: {
  open: boolean;
  onClose: () => void;
  employeeId: string;
  appraisalId?: string;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const s = useSubmit();
  const [kind, setKind] = useState<'pip' | 'development'>('development');
  const [f, setF] = useState({
    gaps: '',
    improvements: '',
    training: '',
    outcomes: '',
    deadline: '',
    reviews: '',
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/hr/performance/plans', {
        method: 'POST',
        body: {
          employeeId,
          ...(appraisalId ? { appraisalId } : {}),
          kind,
          gaps: f.gaps.trim(),
          improvements: f.improvements.trim(),
          training: f.training.trim() || null,
          outcomes: f.outcomes.trim(),
          deadline: f.deadline,
          reviewDates: f.reviews.split(/[\s,]+/).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)),
        },
      });
      await qc.invalidateQueries();
      toast('Plan created; the employee has been told');
      setF({ gaps: '', improvements: '', training: '', outcomes: '', deadline: '', reviews: '' });
      onClose();
    });
  };
  return (
    <Modal open={open} onClose={onClose} title="New plan" wide>
      <form onSubmit={submit}>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <div className="form-grid">
          <SelectField
            label="Kind of plan"
            value={kind}
            onChange={(e) => setKind(e.target.value as 'pip' | 'development')}
          >
            <option value="development">Development plan</option>
            <option value="pip">Performance improvement plan (PIP)</option>
          </SelectField>
          <TextField
            label="Improve by"
            type="date"
            min={lagosToday()}
            value={f.deadline}
            onChange={set('deadline')}
            required
          />
          <div className="full">
            <TextAreaField
              label="Performance gaps found"
              rows={3}
              value={f.gaps}
              onChange={set('gaps')}
              required
            />
          </div>
          <div className="full">
            <TextAreaField
              label="Improvements required"
              rows={3}
              value={f.improvements}
              onChange={set('improvements')}
              required
            />
          </div>
          <div className="full">
            <TextAreaField
              label="Recommended training"
              rows={2}
              value={f.training}
              onChange={set('training')}
            />
          </div>
          <div className="full">
            <TextAreaField
              label="Expected outcomes"
              rows={3}
              value={f.outcomes}
              onChange={set('outcomes')}
              required
            />
          </div>
          <div className="full">
            <TextField
              label="Follow-up review dates"
              value={f.reviews}
              onChange={set('reviews')}
              placeholder="2027-02-01, 2027-03-01"
              hint="YYYY-MM-DD, separated by commas."
            />
          </div>
        </div>
        <div className="form-actions">
          <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={s.pending}>
            Create plan
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function RecommendModal({
  open,
  onClose,
  appraisalId,
}: {
  open: boolean;
  onClose: () => void;
  appraisalId: string;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const s = useSubmit();
  const [kind, setKind] = useState('training');
  const [details, setDetails] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/hr/performance/recommendations', {
        method: 'POST',
        body: { appraisalId, kind, details: details.trim() },
      });
      await qc.invalidateQueries();
      toast('Recommendation sent to HR for a decision');
      setDetails('');
      onClose();
    });
  };
  return (
    <Modal open={open} onClose={onClose} title="Recommend">
      <form onSubmit={submit}>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <div className="form-grid">
          <div className="full">
            <SelectField
              label="Recommendation"
              value={kind}
              onChange={(e) => setKind(e.target.value)}
            >
              {Object.entries(RECOMMENDATION_LABEL).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </SelectField>
          </div>
          <div className="full">
            <TextAreaField
              label="Details"
              rows={4}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              required
            />
          </div>
        </div>
        <p className="muted small">
          It goes to HR to approve or reject. Nothing changes in payroll or the employee’s record by
          itself.
        </p>
        <div className="form-actions">
          <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={s.pending}>
            Send
          </Button>
        </div>
      </form>
    </Modal>
  );
}
