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
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

type ProfType = 'accountant' | 'lawyer';

interface ServiceRequestRow {
  id: string;
  reference: string;
  professional_type: ProfType;
  business_name: string;
  contact_name: string;
  contact_email: string;
  contact_phone: string;
  location: string;
  service_type: string;
  description: string;
  status: 'pending' | 'assigned' | 'in_progress' | 'completed' | 'cancelled';
  admin_notes: string | null;
  assigned_at: string | null;
  created_at: string;
  assigned_professional_name: string | null;
  assigned_professional_firm: string | null;
  assigned_professional_email: string | null;
  assigned_professional_phone: string | null;
  assigned_professional_qualifications: string | null;
}

interface RequestsResponse {
  businessName: string;
  defaultLocation: string;
  requests: ServiceRequestRow[];
}

const ACCOUNTANT_SERVICES = [
  'Bookkeeping & Monthly Accounts',
  'Tax Filing & FIRS / LIRS Compliance',
  'Statutory Audit Preparation',
  'Financial Advisory & Budgeting',
  'Payroll & Statutory Remittances',
  'Zakah Computation & Verification',
  'Other Accounting Service',
];

const LAWYER_SERVICES = [
  'Company Registration & CAC Filing',
  'Contract Drafting & Legal Review',
  'Regulatory & Licensing Compliance',
  'Shari’ah Commercial Contracts',
  'Employment & HR Legal Advisory',
  'Dispute Resolution & Representation',
  'Other Legal Service',
];

const STATUS_LABELS: Record<ServiceRequestRow['status'], string> = {
  pending: 'Pending',
  assigned: 'Assigned',
  in_progress: 'In Progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export default function ProfessionalServicesPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const { state } = useSession();
  const me = state.status === 'ready' ? state.me : null;
  const q = useApi<RequestsResponse>('/professional-services/requests');

  const [openType, setOpenType] = useState<ProfType | null>(null);
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [location, setLocation] = useState('');
  const [serviceType, setServiceType] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [lastRef, setLastRef] = useState<{ reference: string; type: ProfType } | null>(null);

  const openModal = (type: ProfType) => {
    setOpenType(type);
    setContactName(me?.name ?? '');
    setContactEmail(me?.email ?? '');
    setContactPhone(me?.phone ?? '');
    setLocation(q.data?.defaultLocation ?? '');
    setServiceType(type === 'accountant' ? ACCOUNTANT_SERVICES[0]! : LAWYER_SERVICES[0]!);
    setDescription('');
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!openType) return;
    setBusy(true);
    try {
      const res = await api<{ id: string; reference: string; status: string }>(
        '/professional-services/requests',
        {
          method: 'POST',
          body: {
            professionalType: openType,
            contactName: contactName.trim(),
            contactEmail: contactEmail.trim(),
            contactPhone: contactPhone.trim(),
            location: location.trim(),
            serviceType,
            description: description.trim(),
          },
        },
      );
      setLastRef({ reference: res.reference, type: openType });
      toast(`Request ${res.reference} submitted successfully`, 'success');
      setOpenType(null);
      await qc.invalidateQueries();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (id: string, ref: string) => {
    setBusy(true);
    try {
      await api(`/professional-services/requests/${id}/cancel`, { method: 'POST', body: {} });
      toast(`Request ${ref} cancelled`, 'info');
      await qc.invalidateQueries();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const services = openType === 'lawyer' ? LAWYER_SERVICES : ACCOUNTANT_SERVICES;
  const requests = q.data?.requests ?? [];

  return (
    <>
      <PageHead
        title="Professional Services"
        sub="Request a verified Accountant or Lawyer through Barakah Suite. Our team matches your request with a qualified professional and notifies you once assigned."
      />

      {lastRef && (
        <Alert tone="success">
          <strong>Request Submitted!</strong> Your {lastRef.type} request has been received with
          reference <code>{lastRef.reference}</code>. You will receive a notification as soon as a
          qualified {lastRef.type} is assigned.
        </Alert>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
          gap: 16,
          marginBottom: 20,
        }}
      >
        <Card title="Request an Accountant">
          <p className="small muted" style={{ marginTop: 0 }}>
            Get matched with a verified chartered accountant for bookkeeping, tax compliance,
            audits, payroll, or Zakah assessment.
          </p>
          <Button onClick={() => openModal('accountant')}>Request an Accountant</Button>
        </Card>

        <Card title="Request a Lawyer">
          <p className="small muted" style={{ marginTop: 0 }}>
            Get matched with a verified commercial or Shari&apos;ah lawyer for CAC filings,
            contracts, regulatory compliance, or legal advisory.
          </p>
          <Button onClick={() => openModal('lawyer')}>Request a Lawyer</Button>
        </Card>
      </div>

      <Card title="Your Service Requests">
        {q.isLoading ? (
          <Skeleton lines={4} />
        ) : requests.length === 0 ? (
          <EmptyState icon="briefcase" title="No professional service requests yet">
            Select Request an Accountant or Request a Lawyer above to submit your first request.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Professional</th>
                  <th>Service Required</th>
                  <th>Assigned To</th>
                  <th>Status</th>
                  <th>Submitted</th>
                  <th className="num-col">Action</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <code>{r.reference}</code>
                    </td>
                    <td>
                      <Badge tone="neutral">
                        {r.professional_type === 'accountant' ? 'Accountant' : 'Lawyer'}
                      </Badge>
                    </td>
                    <td>
                      <strong>{r.service_type}</strong>
                      <div className="small muted">{r.description}</div>
                    </td>
                    <td>
                      {r.assigned_professional_name ? (
                        <div>
                          <strong>{r.assigned_professional_name}</strong>
                          {r.assigned_professional_firm && (
                            <div className="small muted">{r.assigned_professional_firm}</div>
                          )}
                          <div className="small muted">
                            {[r.assigned_professional_email, r.assigned_professional_phone]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </div>
                      ) : (
                        <span className="small muted">Awaiting assignment</span>
                      )}
                    </td>
                    <td>
                      <StatusBadge status={STATUS_LABELS[r.status]} />
                    </td>
                    <td className="small">{new Date(r.created_at).toLocaleDateString()}</td>
                    <td className="num-col">
                      <RowActions
                        title={r.reference}
                        actions={[
                          {
                            label: 'Cancel request',
                            danger: true,
                            hidden: r.status !== 'pending',
                            onSelect: () => cancel(r.id, r.reference),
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

      <Modal
        open={Boolean(openType)}
        onClose={() => setOpenType(null)}
        title={openType === 'lawyer' ? 'Request a Lawyer' : 'Request an Accountant'}
      >
        <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
          <TextField label="Business name" value={q.data?.businessName ?? ''} readOnly />
          <TextField
            label="Contact person's name"
            required
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
          />
          <div className="form-row">
            <TextField
              label="Email address"
              type="email"
              required
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
            />
            <TextField
              label="Phone number"
              type="tel"
              required
              placeholder="+234..."
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
            />
          </div>
          <TextField
            label="Location"
            required
            placeholder="e.g. Lagos, Abuja, Kano"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          />
          <SelectField
            label="Type of service required"
            value={serviceType}
            onChange={(e) => setServiceType(e.target.value)}
          >
            {services.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Description of service required"
            required
            placeholder="Briefly describe your business need, timeline, and any specific requirements"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setOpenType(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Submit request
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
