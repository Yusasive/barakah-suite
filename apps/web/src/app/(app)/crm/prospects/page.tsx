'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  MoneyField,
  PageHead,
  parseNairaToKobo,
  SelectField,
  Skeleton,
  Stat,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm';
import { PartyCell, SearchBox } from '@/components/list-kit';
import { api } from '@/lib/api';
import type { LeadSource } from '@/lib/crm-types';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useDebounced } from '@/lib/use-debounced';
import { useSubmit } from '@/lib/use-submit';

interface Prospect {
  id: string;
  name: string;
  company: string | null;
  phone: string | null;
  phoneE164: string | null;
  email: string | null;
  sourceId: string | null;
  sourceName: string | null;
  ownerId: string | null;
  ownerName: string | null;
  notes: string | null;
  convertedLeadId: string | null;
  convertedLeadTitle: string | null;
  convertedAt: string | null;
  createdAt: string;
}

export default function CrmProspectsPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const canCreate = can('crm:lead:create');
  const canEdit = can('crm:lead:edit');

  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const [statusFilter, setStatusFilter] = useState<'pending' | 'converted' | 'all'>('pending');
  const [sourceFilter, setSourceFilter] = useState('');

  // Add / edit prospect modal
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Prospect | null>(null);
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [notes, setNotes] = useState('');

  // Convert to lead modal
  const [converting, setConverting] = useState<Prospect | null>(null);
  const [leadTitle, setLeadTitle] = useState('');
  const [leadSourceId, setLeadSourceId] = useState('');
  const [leadValue, setLeadValue] = useState('');
  const [leadCloseDate, setLeadCloseDate] = useState('');
  const [leadOwnerId, setLeadOwnerId] = useState('');

  const [deleting, setDeleting] = useState<Prospect | null>(null);

  const q = useApi<{
    counts: { pending: number; converted: number };
    prospects: Prospect[];
  }>('/crm/prospects', {
    search: term || undefined,
    status: statusFilter,
    sourceId: sourceFilter || undefined,
  });
  const sourcesQ = useApi<{ sources: LeadSource[] }>('/crm/lead-sources');
  const usersQ = useApi<{ members: Array<{ userId: string; name: string }> }>(
    '/org/users',
    undefined,
    { enabled: can('org:user:read') },
  );

  const prospects = q.data?.prospects ?? [];
  const sources = sourcesQ.data?.sources ?? [];
  const members = usersQ.data?.members ?? [];

  const openNew = () => {
    s.clear();
    setEditing(null);
    setName('');
    setCompany('');
    setPhone('');
    setEmail('');
    setSourceId('');
    setOwnerId('');
    setNotes('');
    setOpen(true);
  };

  const openEdit = (p: Prospect) => {
    s.clear();
    setEditing(p);
    setName(p.name);
    setCompany(p.company ?? '');
    setPhone(p.phone ?? '');
    setEmail(p.email ?? '');
    setSourceId(p.sourceId ?? '');
    setOwnerId(p.ownerId ?? '');
    setNotes(p.notes ?? '');
    setOpen(true);
  };

  const openConvert = (p: Prospect) => {
    s.clear();
    setConverting(p);
    setLeadTitle(p.company ? `${p.company} — ${p.name}` : p.name);
    setLeadSourceId(p.sourceId ?? '');
    setLeadValue('');
    setLeadCloseDate('');
    setLeadOwnerId(p.ownerId ?? '');
  };

  const saveProspect = (e: React.FormEvent) => {
    e.preventDefault();
    const body = {
      name: name.trim(),
      company: company.trim() || null,
      phone: phone.trim() || null,
      email: email.trim() || null,
      sourceId: sourceId || null,
      ownerId: ownerId || null,
      notes: notes.trim() || null,
    };
    void s.run(async () => {
      if (editing) {
        await api(`/crm/prospects/${editing.id}`, { method: 'PATCH', body });
        toast('Prospect updated');
      } else {
        await api('/crm/prospects', { method: 'POST', body });
        toast('Prospect added');
      }
      setOpen(false);
      await qc.invalidateQueries();
    });
  };

  const confirmConvert = (e: React.FormEvent) => {
    e.preventDefault();
    if (!converting) return;
    let valueKobo = 0n;
    if (leadValue.trim()) {
      const parsed = parseNairaToKobo(leadValue);
      if (parsed === null || parsed < 0n) {
        s.fail('Enter a valid expected value in Naira.');
        return;
      }
      valueKobo = parsed;
    }
    void s.run(async () => {
      await api(`/crm/prospects/${converting.id}/convert`, {
        method: 'POST',
        body: {
          title: leadTitle.trim(),
          sourceId: leadSourceId || null,
          expectedValue: valueKobo.toString(),
          expectedCloseDate: leadCloseDate || null,
          ownerId: leadOwnerId || null,
        },
      });
      toast('Prospect converted to a lead in the sales pipeline');
      setConverting(null);
      await qc.invalidateQueries();
    });
  };

  const confirmDelete = () => {
    if (!deleting) return;
    const target = deleting;
    setDeleting(null);
    void s.run(async () => {
      await api(`/crm/prospects/${target.id}`, { method: 'DELETE' });
      toast('Prospect deleted');
      await qc.invalidateQueries();
    });
  };

  return (
    <>
      <PageHead
        title="Prospects"
        sub="Potential customers yet to be converted into sales pipeline leads."
        actions={
          canCreate && (
            <Button onClick={openNew}>
              <Icon name="plus" size="sm" /> Add prospect
            </Button>
          )
        }
      />

      {s.message && <Alert tone="danger">{s.message}</Alert>}

      <div className="stats">
        <Stat
          icon="hourglass"
          label="Pending prospects"
          value={String(q.data?.counts.pending ?? 0)}
          hint="Not yet converted to leads"
        />
        <Stat
          icon="circle-check"
          label="Converted to leads"
          value={String(q.data?.counts.converted ?? 0)}
          hint="Moved into the sales pipeline"
        />
      </div>

      <Card>
        <div className="toolbar">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder="Search name, company, phone or email..."
          />
          <SelectField
            label="Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'pending' | 'converted' | 'all')}
          >
            <option value="pending">Pending conversion</option>
            <option value="converted">Converted to lead</option>
            <option value="all">All prospects</option>
          </SelectField>
          <SelectField
            label="Source"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
          >
            <option value="">All sources</option>
            {sources.map((src) => (
              <option key={src.id} value={src.id}>
                {src.name}
              </option>
            ))}
          </SelectField>
        </div>

        {q.isPending ? (
          <Skeleton lines={5} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : prospects.length === 0 ? (
          <EmptyState icon="users" title="No prospects here">
            {statusFilter === 'pending'
              ? 'Add potential customers here, then convert them to leads once they are ready for the sales pipeline.'
              : 'No prospects match your filters.'}
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Prospect</th>
                  <th>Contact</th>
                  <th>Source</th>
                  <th>Owner</th>
                  <th>Status</th>
                  <th>Added</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {prospects.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <PartyCell name={p.name} />
                      {p.company && <div className="muted small">{p.company}</div>}
                    </td>
                    <td>
                      <div>{p.phoneE164 ?? p.phone ?? '—'}</div>
                      {p.email && <div className="muted small">{p.email}</div>}
                    </td>
                    <td>{p.sourceName ?? '—'}</td>
                    <td>{p.ownerName ?? '—'}</td>
                    <td>
                      {p.convertedAt ? (
                        <Badge tone="success">Converted to lead</Badge>
                      ) : (
                        <Badge tone="info">Prospect</Badge>
                      )}
                    </td>
                    <td>{showDate(p.createdAt.slice(0, 10))}</td>
                    <td className="num-col">
                      <div className="actions">
                        {!p.convertedAt && canCreate && (
                          <Button small onClick={() => openConvert(p)}>
                            Convert to lead
                          </Button>
                        )}
                        {p.convertedAt && (
                          <Link href="/crm" className="btn btn-sm btn-secondary">
                            View pipeline
                          </Link>
                        )}
                        {!p.convertedAt && canEdit && (
                          <>
                            <Button small variant="ghost" onClick={() => openEdit(p)}>
                              Edit
                            </Button>
                            <Button small variant="ghost" onClick={() => setDeleting(p)}>
                              Delete
                            </Button>
                          </>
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

      <Modal
        open={open}
        onClose={() => {
          setOpen(false);
          s.clear();
        }}
        title={editing ? 'Edit prospect' : 'Add potential customer'}
        error={s.message}
      >
        <form onSubmit={saveProspect}>
          <div className="form-grid">
            <TextField
              label="Full name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Musa Ibrahim"
              required
            />
            <TextField
              label="Company (optional)"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="e.g. Kano Foods Ltd"
            />
            <TextField
              label="Phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0803 123 4567"
            />
            <TextField
              label="E-mail"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <SelectField
              label="Source"
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
            >
              <option value="">None</option>
              {sources.map((src) => (
                <option key={src.id} value={src.id}>
                  {src.name}
                </option>
              ))}
            </SelectField>
            {members.length > 0 && (
              <SelectField
                label="Assigned sales rep"
                value={ownerId}
                onChange={(e) => setOwnerId(e.target.value)}
              >
                <option value="">Default (me)</option>
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name}
                  </option>
                ))}
              </SelectField>
            )}
            <div className="full">
              <TextAreaField
                label="Notes (optional)"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="What they are interested in, where you met them…"
              />
            </div>
          </div>
          <div className="form-actions">
            <Button
              allowReadOnly
              type="button"
              variant="ghost"
              onClick={() => {
                setOpen(false);
                s.clear();
              }}
            >
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save prospect
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={converting !== null}
        onClose={() => {
          setConverting(null);
          s.clear();
        }}
        title={converting ? `Convert ${converting.name} to a lead` : 'Convert to lead'}
        error={s.message}
      >
        <form onSubmit={confirmConvert}>
          <div className="form-grid">
            <div className="full">
              <TextField
                label="Lead title"
                value={leadTitle}
                onChange={(e) => setLeadTitle(e.target.value)}
                placeholder="e.g. Wholesale supply order"
                required
              />
            </div>
            <SelectField
              label="Source"
              value={leadSourceId}
              onChange={(e) => setLeadSourceId(e.target.value)}
            >
              <option value="">None</option>
              {sources.map((src) => (
                <option key={src.id} value={src.id}>
                  {src.name}
                </option>
              ))}
            </SelectField>
            <MoneyField
              label="Expected value (NGN)"
              value={leadValue}
              onChange={(e) => setLeadValue(e.target.value)}
              placeholder="500000.00"
            />
            <TextField
              label="Expected close date"
              type="date"
              value={leadCloseDate}
              onChange={(e) => setLeadCloseDate(e.target.value)}
            />
            {members.length > 0 && (
              <SelectField
                label="Sales rep / owner"
                value={leadOwnerId}
                onChange={(e) => setLeadOwnerId(e.target.value)}
              >
                <option value="">Default (me)</option>
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name}
                  </option>
                ))}
              </SelectField>
            )}
          </div>
          <div className="form-actions">
            <Button
              allowReadOnly
              type="button"
              variant="ghost"
              onClick={() => {
                setConverting(null);
                s.clear();
              }}
            >
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Convert to lead
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleting !== null}
        title={deleting ? `Delete prospect "${deleting.name}"?` : 'Delete prospect?'}
        confirmLabel="Delete"
        danger
        pending={s.pending}
        onClose={() => setDeleting(null)}
        onConfirm={confirmDelete}
      >
        This potential customer will be permanently removed.
      </ConfirmDialog>
    </>
  );
}
