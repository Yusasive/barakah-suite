'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Modal,
  PageHead,
  RowActions,
  SelectField,
  Skeleton,
  StatusBadge,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { PAGE_SIZE, Pager } from '@/components/console';
import { useDebounced } from '@/lib/use-debounced';
import { act, ApiError, get, qs } from '@/lib/api';

interface BroadcastRow {
  id: string;
  title: string;
  body: string;
  channel: 'in_app' | 'email' | 'both';
  audience_filter: { status?: string; planKey?: string };
  status: 'draft' | 'sent';
  recipient_count: number;
  delivered_count: number;
  failed_count: number;
  sent_at: string | null;
  created_at: string;
}

export default function AdminBroadcastsPage() {
  const toast = useToast();
  const [rows, setRows] = useState<BroadcastRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [channel, setChannel] = useState<'in_app' | 'email' | 'both'>('both');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterPlan, setFilterPlan] = useState('');
  // how many businesses the audience reaches, shown while composing and before sending (ADM-06)
  const [reach, setReach] = useState<number | null>(null);
  const [confirming, setConfirming] = useState<BroadcastRow | null>(null);
  const [confirmReach, setConfirmReach] = useState<number | null>(null);
  const planQ = useDebounced(filterPlan.trim(), 300);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setReach(null);
    get<{ businesses: number }>(
      `/admin/broadcasts/audience${qs({ status: filterStatus || undefined, planKey: planQ || undefined })}`,
    )
      .then((r) => alive && setReach(r.businesses))
      .catch(() => alive && setReach(null));
    return () => {
      alive = false;
    };
  }, [open, filterStatus, planQ]);
  const openConfirm = (b: BroadcastRow) => {
    setConfirming(b);
    setConfirmReach(null);
    get<{ businesses: number }>(
      `/admin/broadcasts/audience${qs({ status: b.audience_filter?.status, planKey: b.audience_filter?.planKey })}`,
    )
      .then((r) => setConfirmReach(r.businesses))
      .catch(() => setConfirmReach(null));
  };
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState<number>();

  const load = useCallback(async () => {
    try {
      const res = await get<{ broadcasts: BroadcastRow[]; total: number }>(
        `/admin/broadcasts?limit=${PAGE_SIZE}&offset=${offset}`,
      );
      setRows(res.broadcasts);
      setTotal(res.total);
      setError(null);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 403
          ? 'Your role cannot manage platform broadcasts.'
          : (e as Error).message,
      );
    }
  }, [offset]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setBusyId('create');
    try {
      await act('POST', '/admin/broadcasts', {
        title: title.trim(),
        body: body.trim(),
        channel,
        audienceFilter: {
          status: filterStatus || undefined,
          planKey: filterPlan.trim() || undefined,
        },
      });
      toast('Broadcast draft saved', 'success');
      setOpen(false);
      setTitle('');
      setBody('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  }

  async function sendNow(id: string) {
    setBusyId(id);
    try {
      const res = await act<{ recipientCount: number; deliveredCount: number }>(
        'POST',
        `/admin/broadcasts/${id}/send`,
      );
      toast(
        `Broadcast dispatched to ${res.recipientCount} companies (${res.deliveredCount} delivered)`,
        'success',
      );
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <PageHead
        title="Platform Broadcasts"
        sub="Compose and send segmented platform announcements to business owners and track recipient delivery counts."
        actions={<Button onClick={() => setOpen(true)}>Compose broadcast</Button>}
      />

      {error && <Alert tone="danger">{error}</Alert>}

      <Card>
        {!rows ? (
          <Skeleton lines={5} />
        ) : rows.length === 0 ? (
          <EmptyState icon="bell" title="No broadcasts created yet" />
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Announcement</th>
                  <th>Channel &amp; Audience</th>
                  <th>Status</th>
                  <th className="num-col">Delivery</th>
                  <th className="num-col">Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <strong>{b.title}</strong>
                      <div className="small muted">{b.body.slice(0, 120)}</div>
                    </td>
                    <td>
                      <Badge tone="info">{b.channel}</Badge>
                      {(b.audience_filter?.status || b.audience_filter?.planKey) && (
                        <div className="small muted" style={{ marginTop: 4 }}>
                          {b.audience_filter.status ?? 'any status'} ·{' '}
                          {b.audience_filter.planKey ?? 'all plans'}
                        </div>
                      )}
                    </td>
                    <td>
                      <StatusBadge status={b.status} />
                    </td>
                    <td className="num-col">
                      {b.status === 'sent' ? (
                        <span className="small">
                          {b.recipient_count} businesses
                          <span className="cell-sub">
                            {b.delivered_count} delivered
                            {b.failed_count ? ` · ${b.failed_count} failed` : ''}
                          </span>
                        </span>
                      ) : (
                        <span className="muted small">Not sent yet</span>
                      )}
                    </td>
                    <td className="num-col">
                      {b.status === 'draft' ? (
                        <RowActions
                          title={b.title}
                          actions={[
                            { label: 'Send…', icon: 'send', onSelect: () => openConfirm(b) },
                          ]}
                        />
                      ) : (
                        <span className="small muted">
                          Sent{' '}
                          {b.sent_at
                            ? new Date(b.sent_at).toLocaleString('en-NG', {
                                day: 'numeric',
                                month: 'short',
                                year: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : ''}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager total={total} offset={offset} onChange={setOffset} noun="broadcasts" />
      </Card>

      <Modal open={open} title="Compose broadcast" onClose={() => setOpen(false)}>
        <form onSubmit={onCreate} className="stack-form">
          <TextField
            label="Subject / Title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
          <TextAreaField
            label="Message body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            required
          />
          <SelectField
            label="Channel"
            value={channel}
            onChange={(e) => setChannel(e.target.value as typeof channel)}
          >
            <option value="both">In-app &amp; Email</option>
            <option value="email">Email to owners</option>
            <option value="in_app">In-app notice only</option>
          </SelectField>
          <SelectField
            label="Audience status filter (optional)"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
          >
            <option value="">All active &amp; trialing businesses</option>
            <option value="active">Active businesses only</option>
            <option value="trialing">Trialing subscribers only</option>
            <option value="past_due">Past-due subscribers only</option>
          </SelectField>
          <TextField
            label="Plan key filter (optional)"
            value={filterPlan}
            onChange={(e) => setFilterPlan(e.target.value)}
            placeholder="e.g. growth-standard"
          />
          <div className="broadcast-preview" aria-label="Preview">
            <span className="mini-title" style={{ margin: 0 }}>
              Preview
            </span>
            <strong>{title.trim() || 'Your title'}</strong>
            <p>{body.trim() || 'Your message appears here, as business owners will read it.'}</p>
            <span className="muted small">
              {reach === null
                ? 'Counting the audience…'
                : `Reaches ${reach} business${reach === 1 ? '' : 'es'} · ${
                    channel === 'both'
                      ? 'in the app and by e-mail'
                      : channel === 'email'
                        ? 'by e-mail to owners'
                        : 'in the app only'
                  }`}
            </span>
          </div>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button variant="secondary" type="button" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === 'create'}>
              Save draft
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(confirming)}
        onClose={() => setConfirming(null)}
        title={`Send "${confirming?.title ?? ''}"?`}
        sub="A broadcast cannot be recalled once it is sent."
      >
        <p style={{ margin: 0 }}>
          {confirmReach === null
            ? 'Counting who it reaches…'
            : `It goes to ${confirmReach} business${confirmReach === 1 ? '' : 'es'}${
                confirming?.channel === 'in_app'
                  ? ' in the app'
                  : ', including an e-mail to each owner'
              }.`}
        </p>
        <div className="actions" style={{ justifyContent: 'flex-end' }}>
          <Button variant="secondary" onClick={() => setConfirming(null)}>
            Cancel
          </Button>
          <Button
            loading={busyId === confirming?.id}
            disabled={confirmReach === null || confirmReach === 0}
            onClick={() => {
              const b = confirming!;
              setConfirming(null);
              void sendNow(b.id);
            }}
          >
            Send now
          </Button>
        </div>
      </Modal>
    </>
  );
}
