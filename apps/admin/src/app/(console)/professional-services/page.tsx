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
  TextField,
  useToast,
} from '@barakah/ui';
import Link from 'next/link';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { SectionTabs } from '@/components/console';
import { act, ApiError, get } from '@/lib/api';

type ProfRole = 'accountant' | 'lawyer';
type ReqStatus = 'pending' | 'assigned' | 'in_progress' | 'completed' | 'cancelled';

interface AdminRequestRow {
  id: string;
  tenant_id: string;
  reference: string;
  professional_type: ProfRole;
  business_name: string;
  contact_name: string;
  contact_email: string;
  contact_phone: string;
  location: string;
  service_type: string;
  description: string;
  status: ReqStatus;
  admin_notes: string | null;
  assigned_professional_id: string | null;
  assigned_professional_name: string | null;
  assigned_professional_firm: string | null;
  assigned_professional_email: string | null;
  assigned_at: string | null;
  created_at: string;
}

interface ProfessionalRow {
  id: string;
  role_type: ProfRole;
  full_name: string;
  firm_name: string | null;
  email: string;
  phone: string | null;
  location: string | null;
  qualifications: string | null;
  specialisations: string[];
  bio: string | null;
  is_verified: boolean;
  is_active: boolean;
  created_at: string;
}

const STATUS_LABELS: Record<ReqStatus, string> = {
  pending: 'Pending',
  assigned: 'Assigned',
  in_progress: 'In Progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export default function AdminProfessionalServicesPage() {
  const toast = useToast();
  const [tab, setTab] = useState<'requests' | 'directory'>('requests');
  const [requests, setRequests] = useState<AdminRequestRow[] | null>(null);
  const [professionals, setProfessionals] = useState<ProfessionalRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Filters
  const [fType, setFType] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [fFrom, setFFrom] = useState('');
  const [fTo, setFTo] = useState('');

  // Assign modal
  const [assignTarget, setAssignTarget] = useState<AdminRequestRow | null>(null);
  const [assignProfId, setAssignProfId] = useState('');
  const [assignNotes, setAssignNotes] = useState('');

  // Status modal
  const [statusTarget, setStatusTarget] = useState<AdminRequestRow | null>(null);
  const [nextStatus, setNextStatus] = useState<ReqStatus>('in_progress');
  const [statusNotes, setStatusNotes] = useState('');

  // Add professional modal
  const [profOpen, setProfOpen] = useState(false);
  const [pRole, setPRole] = useState<ProfRole>('accountant');
  const [pName, setPName] = useState('');
  const [pFirm, setPFirm] = useState('');
  const [pEmail, setPEmail] = useState('');
  const [pPhone, setPPhone] = useState('');
  const [pLocation, setPLocation] = useState('');
  const [pQuals, setPQuals] = useState('');
  const [pSpecs, setPSpecs] = useState('');
  const [pBio, setPBio] = useState('');

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (fType) qs.set('professionalType', fType);
      if (fStatus) qs.set('status', fStatus);
      if (fFrom) qs.set('from', fFrom);
      if (fTo) qs.set('to', fTo);
      const qStr = qs.toString() ? `?${qs.toString()}` : '';

      const [rRes, pRes] = await Promise.all([
        get<{ requests: AdminRequestRow[] }>(`/admin/professional-services/requests${qStr}`),
        get<{ professionals: ProfessionalRow[] }>('/admin/professional-services/professionals'),
      ]);
      setRequests(rRes.requests);
      setProfessionals(pRes.professionals);
      setError(null);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 403
          ? 'Your role cannot manage Professional Services requests.'
          : (e as Error).message,
      );
    }
  }, [fType, fStatus, fFrom, fTo]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onAssign(e: FormEvent) {
    e.preventDefault();
    if (!assignTarget || !assignProfId) return;
    setBusy(true);
    try {
      await act('POST', `/admin/professional-services/requests/${assignTarget.id}/assign`, {
        professionalId: assignProfId,
        adminNotes: assignNotes.trim() || undefined,
      });
      toast('Professional assigned and email notifications sent', 'success');
      setAssignTarget(null);
      setAssignNotes('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onUpdateStatus(e: FormEvent) {
    e.preventDefault();
    if (!statusTarget) return;
    setBusy(true);
    try {
      await act('PATCH', `/admin/professional-services/requests/${statusTarget.id}/status`, {
        status: nextStatus,
        adminNotes: statusNotes.trim() || undefined,
      });
      toast(`Request marked ${STATUS_LABELS[nextStatus]}`, 'success');
      setStatusTarget(null);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onCreateProfessional(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const specs = pSpecs
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await act('POST', '/admin/professional-services/professionals', {
        roleType: pRole,
        fullName: pName.trim(),
        firmName: pFirm.trim() || undefined,
        email: pEmail.trim(),
        phone: pPhone.trim() || undefined,
        location: pLocation.trim() || undefined,
        qualifications: pQuals.trim() || undefined,
        specialisations: specs,
        bio: pBio.trim() || undefined,
        isVerified: true,
      });
      toast(`${pRole === 'accountant' ? 'Accountant' : 'Lawyer'} added to directory`, 'success');
      setProfOpen(false);
      setPName('');
      setPFirm('');
      setPEmail('');
      setPPhone('');
      setPLocation('');
      setPQuals('');
      setPSpecs('');
      setPBio('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function toggleProfessional(p: ProfessionalRow) {
    setBusy(true);
    try {
      await act('PATCH', `/admin/professional-services/professionals/${p.id}`, {
        isActive: !p.is_active,
      });
      toast(p.is_active ? 'Professional deactivated' : 'Professional reactivated', 'success');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  const matchingPros = assignTarget
    ? (professionals ?? []).filter(
        (p) => p.is_active && p.role_type === assignTarget.professional_type,
      )
    : [];

  return (
    <>
      <PageHead
        title="Professional Services Requests"
        sub="Manage Accountant and Lawyer requests from businesses, maintain the verified professional directory, assign professionals, and track status."
        actions={<Button onClick={() => setProfOpen(true)}>Add Accountant / Lawyer</Button>}
      />

      {error && <Alert tone="danger">{error}</Alert>}

      <SectionTabs
        label="Professional Services sections"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'requests', label: 'Service Requests', icon: 'inbox', count: requests?.length },
          {
            key: 'directory',
            label: 'Accountants & Lawyers Directory',
            icon: 'users',
            count: professionals?.length,
          },
        ]}
      />

      {tab === 'requests' && (
        <Card>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
              gap: 10,
              marginBottom: 16,
            }}
          >
            <SelectField
              label="Service Type"
              value={fType}
              onChange={(e) => setFType(e.target.value)}
            >
              <option value="">All types</option>
              <option value="accountant">Accountant</option>
              <option value="lawyer">Lawyer</option>
            </SelectField>
            <SelectField
              label="Status"
              value={fStatus}
              onChange={(e) => setFStatus(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="pending">Pending</option>
              <option value="assigned">Assigned</option>
              <option value="in_progress">In Progress</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </SelectField>
            <TextField
              label="From date"
              type="date"
              value={fFrom}
              onChange={(e) => setFFrom(e.target.value)}
            />
            <TextField
              label="To date"
              type="date"
              value={fTo}
              onChange={(e) => setFTo(e.target.value)}
            />
          </div>

          {!requests ? (
            <Skeleton lines={5} />
          ) : requests.length === 0 ? (
            <EmptyState icon="inbox" title="No professional service requests match these filters" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Reference &amp; Date</th>
                    <th>Organisation &amp; Contact</th>
                    <th>Type &amp; Service</th>
                    <th>Assigned Professional</th>
                    <th>Status</th>
                    <th className="num-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {requests.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <code>{r.reference}</code>
                        <div className="small muted">
                          {new Date(r.created_at).toLocaleDateString()}
                        </div>
                      </td>
                      <td>
                        <Link className="link" href={`/companies/${r.tenant_id}`}>
                          <strong>{r.business_name}</strong>
                        </Link>
                        <div className="small">
                          {r.contact_name} · {r.location}
                        </div>
                        <div className="small muted">
                          {r.contact_email} · {r.contact_phone}
                        </div>
                      </td>
                      <td>
                        <Badge tone="neutral">
                          {r.professional_type === 'accountant' ? 'Accountant' : 'Lawyer'}
                        </Badge>{' '}
                        <strong>{r.service_type}</strong>
                        <div className="small muted" style={{ marginTop: 4 }}>
                          {r.description}
                        </div>
                      </td>
                      <td>
                        {r.assigned_professional_name ? (
                          <div>
                            <strong>{r.assigned_professional_name}</strong>
                            {r.assigned_professional_firm && (
                              <div className="small muted">{r.assigned_professional_firm}</div>
                            )}
                            <div className="small muted">{r.assigned_professional_email}</div>
                          </div>
                        ) : (
                          <span className="small muted">Unassigned</span>
                        )}
                      </td>
                      <td>
                        <StatusBadge status={STATUS_LABELS[r.status]} />
                      </td>
                      <td className="num-col">
                        <RowActions
                          title={r.contact_name}
                          sub={r.service_type}
                          actions={[
                            {
                              label: r.assigned_professional_id ? 'Reassign' : 'Assign',
                              onSelect: () => {
                                setAssignTarget(r);
                                const first = (professionals ?? []).find(
                                  (p) => p.is_active && p.role_type === r.professional_type,
                                );
                                setAssignProfId(r.assigned_professional_id ?? first?.id ?? '');
                                setAssignNotes(r.admin_notes ?? '');
                              },
                            },
                            {
                              label: 'Change status',
                              onSelect: () => {
                                setStatusTarget(r);
                                setNextStatus(r.status);
                                setStatusNotes(r.admin_notes ?? '');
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
        </Card>
      )}

      {tab === 'directory' && (
        <Card title="Verified Accountants & Lawyers Directory">
          {!professionals ? (
            <Skeleton lines={5} />
          ) : professionals.length === 0 ? (
            <EmptyState icon="users" title="No accountants or lawyers added yet">
              Add verified accountants and lawyers here so they can be assigned to business
              requests.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Professional</th>
                    <th>Role</th>
                    <th>Qualifications &amp; Specialisations</th>
                    <th>Location</th>
                    <th>Status</th>
                    <th className="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {professionals.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.full_name}</strong>
                        {p.firm_name && <div className="small muted">{p.firm_name}</div>}
                        <div className="small muted">
                          {[p.email, p.phone].filter(Boolean).join(' · ')}
                        </div>
                      </td>
                      <td>
                        <Badge tone="neutral">
                          {p.role_type === 'accountant' ? 'Accountant' : 'Lawyer'}
                        </Badge>
                      </td>
                      <td className="small">
                        <div>{p.qualifications ?? '—'}</div>
                        {p.specialisations.length > 0 && (
                          <div className="muted">{p.specialisations.join(', ')}</div>
                        )}
                      </td>
                      <td>{p.location ?? '—'}</td>
                      <td>
                        <Badge tone={p.is_active ? 'success' : 'neutral'}>
                          {p.is_active ? 'Active' : 'Inactive'}
                        </Badge>
                      </td>
                      <td className="num-col">
                        <RowActions
                          title={p.full_name}
                          sub={p.firm_name ?? undefined}
                          actions={[
                            {
                              label: p.is_active ? 'Deactivate' : 'Activate',
                              danger: p.is_active,
                              onSelect: () => toggleProfessional(p),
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
        </Card>
      )}

      {/* Assign Professional Modal */}
      <Modal
        open={Boolean(assignTarget)}
        title={`Assign ${assignTarget?.professional_type === 'lawyer' ? 'Lawyer' : 'Accountant'} · ${assignTarget?.reference ?? ''}`}
        onClose={() => setAssignTarget(null)}
      >
        <form onSubmit={onAssign} className="stack-form">
          {matchingPros.length === 0 ? (
            <Alert tone="warning">
              No active {assignTarget?.professional_type}s in the directory yet. Add one first in
              the Accountants &amp; Lawyers Directory tab.
            </Alert>
          ) : (
            <SelectField
              label="Select professional"
              value={assignProfId}
              onChange={(e) => setAssignProfId(e.target.value)}
            >
              {matchingPros.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.full_name}
                  {p.firm_name ? ` (${p.firm_name})` : ''}
                  {p.location ? ` · ${p.location}` : ''}
                </option>
              ))}
            </SelectField>
          )}
          <TextField
            label="Admin notes (optional)"
            value={assignNotes}
            onChange={(e) => setAssignNotes(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setAssignTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!assignProfId} loading={busy}>
              Assign &amp; notify
            </Button>
          </div>
        </form>
      </Modal>

      {/* Update Status Modal */}
      <Modal
        open={Boolean(statusTarget)}
        title={`Update Status · ${statusTarget?.reference ?? ''}`}
        onClose={() => setStatusTarget(null)}
      >
        <form onSubmit={onUpdateStatus} className="stack-form">
          <SelectField
            label="Request status"
            value={nextStatus}
            onChange={(e) => setNextStatus(e.target.value as ReqStatus)}
          >
            <option value="pending">Pending</option>
            <option value="assigned">Assigned</option>
            <option value="in_progress">In Progress</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </SelectField>
          <TextField
            label="Admin notes"
            value={statusNotes}
            onChange={(e) => setStatusNotes(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setStatusTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save status
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add Professional Modal */}
      <Modal
        open={profOpen}
        title="Add Accountant or Lawyer to Directory"
        onClose={() => setProfOpen(false)}
      >
        <form onSubmit={onCreateProfessional} className="stack-form">
          <SelectField
            label="Role"
            value={pRole}
            onChange={(e) => setPRole(e.target.value as ProfRole)}
          >
            <option value="accountant">Accountant</option>
            <option value="lawyer">Lawyer</option>
          </SelectField>
          <TextField
            label="Full name"
            value={pName}
            onChange={(e) => setPName(e.target.value)}
            required
          />
          <TextField
            label="Firm / Practice name"
            value={pFirm}
            onChange={(e) => setPFirm(e.target.value)}
          />
          <TextField
            label="Email address"
            type="email"
            value={pEmail}
            onChange={(e) => setPEmail(e.target.value)}
            required
          />
          <TextField
            label="Phone number"
            value={pPhone}
            onChange={(e) => setPPhone(e.target.value)}
          />
          <TextField
            label="Location"
            value={pLocation}
            onChange={(e) => setPLocation(e.target.value)}
            placeholder="Lagos / Abuja / Kano"
          />
          <TextField
            label="Qualifications"
            value={pQuals}
            onChange={(e) => setPQuals(e.target.value)}
            placeholder="e.g. FCA (ICAN) / LLB, BL"
          />
          <TextField
            label="Specialisations (comma-separated)"
            value={pSpecs}
            onChange={(e) => setPSpecs(e.target.value)}
            placeholder="Tax Compliance, Audit, Corporate Law"
          />
          <TextField label="Short bio" value={pBio} onChange={(e) => setPBio(e.target.value)} />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setProfOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save professional
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
