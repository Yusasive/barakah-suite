'use client';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Modal,
  PageHead,
  SelectField,
  Skeleton,
  StatusBadge,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { ExportRows } from '@/components/list-export';

interface Incident {
  id: string;
  incident_no: string;
  title: string;
  incident_type: 'safety' | 'health' | 'environment' | 'quality' | 'security' | 'near_miss';
  severity: 'low' | 'medium' | 'high' | 'critical';
  occurred_at: string;
  location: string;
  description: string;
  root_cause: string | null;
  corrective_action: string | null;
  action_owner: string | null;
  status: 'reported' | 'investigating' | 'capa_assigned' | 'closed';
}

interface Audit {
  id: string;
  audit_no: string;
  title: string;
  scope: string;
  criteria: string;
  auditor_name: string;
  audit_date: string;
  non_conformities_count: number;
  findings: string | null;
  status: 'planned' | 'in_progress' | 'completed' | 'closed';
}

const today = () => new Date().toISOString().slice(0, 10);

export default function QhsePage() {
  const toast = useToast();
  const [tab, setTab] = useState<'incidents' | 'audits'>('incidents');
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [audits, setAudits] = useState<Audit[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [incOpen, setIncOpen] = useState(false);
  const [incTitle, setIncTitle] = useState('');
  const [incType, setIncType] = useState<Incident['incident_type']>('safety');
  const [incSeverity, setIncSeverity] = useState<Incident['severity']>('medium');
  const [incDate, setIncDate] = useState(today());
  const [incLocation, setIncLocation] = useState('');
  const [incDesc, setIncDesc] = useState('');

  const [capaTarget, setCapaTarget] = useState<Incident | null>(null);
  const [capaStatus, setCapaStatus] = useState<Incident['status']>('capa_assigned');
  const [rootCause, setRootCause] = useState('');
  const [correctiveAction, setCorrectiveAction] = useState('');
  const [actionOwner, setActionOwner] = useState('');

  const [audOpen, setAudOpen] = useState(false);
  const [audTitle, setAudTitle] = useState('');
  const [audScope, setAudScope] = useState('');
  const [audCriteria, setAudCriteria] = useState('');
  const [auditorName, setAuditorName] = useState('');
  const [audDate, setAudDate] = useState(today());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [iRes, aRes] = await Promise.all([
        api<{ incidents: Incident[] }>('/qhse/incidents'),
        api<{ audits: Audit[] }>('/qhse/audits'),
      ]);
      setIncidents(iRes.incidents);
      setAudits(aRes.audits);
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitIncident(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/qhse/incidents', {
        method: 'POST',
        body: {
          title: incTitle.trim(),
          incidentType: incType,
          severity: incSeverity,
          occurredAt: incDate,
          location: incLocation.trim(),
          description: incDesc.trim(),
        },
      });
      toast('QHSE incident logged', 'success');
      setIncOpen(false);
      setIncTitle('');
      setIncLocation('');
      setIncDesc('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function submitCapa(e: FormEvent) {
    e.preventDefault();
    if (!capaTarget) return;
    setBusy(true);
    try {
      await api(`/qhse/incidents/${capaTarget.id}`, {
        method: 'PATCH',
        body: {
          status: capaStatus,
          rootCause: rootCause.trim() || undefined,
          correctiveAction: correctiveAction.trim() || undefined,
          actionOwner: actionOwner.trim() || undefined,
        },
      });
      toast(`Incident ${capaTarget.incident_no} updated`, 'success');
      setCapaTarget(null);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function submitAudit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/qhse/audits', {
        method: 'POST',
        body: {
          title: audTitle.trim(),
          scope: audScope.trim(),
          criteria: audCriteria.trim(),
          auditorName: auditorName.trim(),
          auditDate: audDate,
        },
      });
      toast('QHSE audit scheduled', 'success');
      setAudOpen(false);
      setAudTitle('');
      setAudScope('');
      setAudCriteria('');
      setAuditorName('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function completeAudit(a: Audit) {
    setBusy(true);
    try {
      await api(`/qhse/audits/${a.id}`, {
        method: 'PATCH',
        body: { status: 'completed', findings: 'Completed compliance inspection' },
      });
      toast(`Audit ${a.audit_no} completed`, 'success');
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
        title="QHSE Compliance"
        sub="Quality, Health, Safety & Environment incident reporting, CAPA tracking, and safety audits."
        actions={
          <div className="actions">
            <ExportRows
              label="Export incidents"
              fileName="qhse-incidents"
              rows={incidents}
              columns={[
                { title: 'Incident', value: (r) => r.incident_no },
                { title: 'Title', value: (r) => r.title },
                { title: 'Type', value: (r) => r.incident_type.replace(/_/g, ' ') },
                { title: 'Severity', value: (r) => r.severity },
                { title: 'Occurred', value: (r) => r.occurred_at },
                { title: 'Location', value: (r) => r.location },
                { title: 'Description', value: (r) => r.description },
                { title: 'Root cause', value: (r) => r.root_cause },
                { title: 'Corrective action', value: (r) => r.corrective_action },
                { title: 'Action owner', value: (r) => r.action_owner },
                { title: 'Status', value: (r) => r.status.replace(/_/g, ' ') },
              ]}
            />
            <div className="segmented" role="tablist" aria-label="QHSE tabs">
              <button
                type="button"
                aria-pressed={tab === 'incidents'}
                onClick={() => setTab('incidents')}
              >
                Incidents ({incidents.length})
              </button>
              <button
                type="button"
                aria-pressed={tab === 'audits'}
                onClick={() => setTab('audits')}
              >
                Audits ({audits.length})
              </button>
            </div>
            {tab === 'incidents' ? (
              <Button onClick={() => setIncOpen(true)}>Report incident</Button>
            ) : (
              <Button onClick={() => setAudOpen(true)}>Schedule audit</Button>
            )}
          </div>
        }
      />

      {loading && <Skeleton lines={5} />}

      {!loading && tab === 'incidents' && (
        <Card title="Safety & Quality Incidents">
          {incidents.length === 0 ? (
            <EmptyState title="No incidents reported">
              All clear — report an incident or near-miss above if one occurs.
            </EmptyState>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Ref</th>
                    <th>Title &amp; Location</th>
                    <th>Type</th>
                    <th>Severity</th>
                    <th>Occurred</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {incidents.map((i) => (
                    <tr key={i.id}>
                      <td>
                        <code>{i.incident_no}</code>
                      </td>
                      <td>
                        <strong>{i.title}</strong>
                        <div className="small muted">{i.location}</div>
                      </td>
                      <td>{i.incident_type.replace('_', ' ')}</td>
                      <td>
                        <Badge
                          tone={
                            i.severity === 'critical' || i.severity === 'high'
                              ? 'danger'
                              : i.severity === 'medium'
                                ? 'warning'
                                : 'info'
                          }
                        >
                          {i.severity}
                        </Badge>
                      </td>
                      <td>{i.occurred_at}</td>
                      <td>
                        <StatusBadge status={i.status} />
                      </td>
                      <td>
                        {i.status !== 'closed' && (
                          <Button
                            small
                            variant="secondary"
                            onClick={() => {
                              setCapaTarget(i);
                              setCapaStatus(i.status);
                              setRootCause(i.root_cause ?? '');
                              setCorrectiveAction(i.corrective_action ?? '');
                              setActionOwner(i.action_owner ?? '');
                            }}
                          >
                            Update / CAPA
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

      {!loading && tab === 'audits' && (
        <Card title="QHSE Audits">
          {audits.length === 0 ? (
            <EmptyState title="No QHSE audits scheduled">
              Schedule a facility, ISO, or safety inspection audit above.
            </EmptyState>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Ref</th>
                    <th>Audit</th>
                    <th>Criteria &amp; Auditor</th>
                    <th>Date</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {audits.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <code>{a.audit_no}</code>
                      </td>
                      <td>
                        <strong>{a.title}</strong>
                        <div className="small muted">{a.scope}</div>
                      </td>
                      <td>
                        <div>{a.criteria}</div>
                        <div className="small muted">{a.auditor_name}</div>
                      </td>
                      <td>{a.audit_date}</td>
                      <td>
                        <StatusBadge status={a.status} />
                      </td>
                      <td>
                        {a.status !== 'completed' && a.status !== 'closed' && (
                          <Button
                            small
                            variant="secondary"
                            disabled={busy}
                            onClick={() => void completeAudit(a)}
                          >
                            Complete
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

      <Modal open={incOpen} onClose={() => setIncOpen(false)} title="Report QHSE incident">
        <form onSubmit={submitIncident} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="Title"
            required
            value={incTitle}
            onChange={(e) => setIncTitle(e.target.value)}
          />
          <div className="form-row">
            <SelectField
              label="Type"
              value={incType}
              onChange={(e) => setIncType(e.target.value as Incident['incident_type'])}
            >
              <option value="safety">Safety</option>
              <option value="near_miss">Near Miss</option>
              <option value="health">Health</option>
              <option value="environment">Environment</option>
              <option value="quality">Quality</option>
              <option value="security">Security</option>
            </SelectField>
            <SelectField
              label="Severity"
              value={incSeverity}
              onChange={(e) => setIncSeverity(e.target.value as Incident['severity'])}
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="critical">Critical</option>
            </SelectField>
          </div>
          <div className="form-row">
            <TextField
              label="Occurred date"
              type="date"
              required
              value={incDate}
              onChange={(e) => setIncDate(e.target.value)}
            />
            <TextField
              label="Location"
              required
              value={incLocation}
              onChange={(e) => setIncLocation(e.target.value)}
            />
          </div>
          <TextAreaField
            label="Description"
            required
            rows={3}
            value={incDesc}
            onChange={(e) => setIncDesc(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setIncOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Report incident
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(capaTarget)}
        onClose={() => setCapaTarget(null)}
        title={`CAPA & Investigation · ${capaTarget?.incident_no ?? ''}`}
      >
        <form onSubmit={submitCapa} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Status"
            value={capaStatus}
            onChange={(e) => setCapaStatus(e.target.value as Incident['status'])}
          >
            <option value="reported">Reported</option>
            <option value="investigating">Investigating</option>
            <option value="capa_assigned">CAPA Assigned</option>
            <option value="closed">Closed</option>
          </SelectField>
          <TextAreaField
            label="Root cause"
            rows={2}
            value={rootCause}
            onChange={(e) => setRootCause(e.target.value)}
          />
          <TextAreaField
            label="Corrective & preventive action"
            rows={2}
            value={correctiveAction}
            onChange={(e) => setCorrectiveAction(e.target.value)}
          />
          <TextField
            label="Action owner"
            value={actionOwner}
            onChange={(e) => setActionOwner(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setCapaTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save CAPA update
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={audOpen} onClose={() => setAudOpen(false)} title="Schedule QHSE audit">
        <form onSubmit={submitAudit} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="Audit title"
            required
            value={audTitle}
            onChange={(e) => setAudTitle(e.target.value)}
          />
          <TextField
            label="Scope"
            required
            placeholder="e.g. Lagos Main Warehouse & Cold Chain"
            value={audScope}
            onChange={(e) => setAudScope(e.target.value)}
          />
          <TextField
            label="Criteria / Standard"
            required
            placeholder="e.g. ISO 45001 & Fire Code"
            value={audCriteria}
            onChange={(e) => setAudCriteria(e.target.value)}
          />
          <div className="form-row">
            <TextField
              label="Lead auditor"
              required
              value={auditorName}
              onChange={(e) => setAuditorName(e.target.value)}
            />
            <TextField
              label="Audit date"
              type="date"
              required
              value={audDate}
              onChange={(e) => setAudDate(e.target.value)}
            />
          </div>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setAudOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Schedule audit
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
