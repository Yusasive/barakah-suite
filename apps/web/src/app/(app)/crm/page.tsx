'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  Money,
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
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { SearchBox } from '@/components/list-kit';
import { api, apiFile, saveFile } from '@/lib/api';
import {
  STAGE_TONE,
  STAGES,
  type CrmContact,
  type CrmSummary,
  type Lead,
  type LeadSource,
  type Stage,
} from '@/lib/crm-types';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useDebounced } from '@/lib/use-debounced';
import { useSubmit } from '@/lib/use-submit';
import { CsvTemplate, TEMPLATES } from '@/components/csv-template';

export default function CrmPipelinePage() {
  const { can } = useSession();
  const toast = useToast();
  const router = useRouter();
  const qc = useQueryClient();
  const s = useSubmit();

  const [view, setView] = useState<'kanban' | 'list'>('kanban');
  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const [sourceFilter, setSourceFilter] = useState('');
  const [stageFilter, setStageFilter] = useState<'' | Stage>('');
  const [dragId, setDragId] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<Stage | null>(null);

  // Email lead modal
  const [emailing, setEmailing] = useState<Lead | null>(null);
  const [emailSubject, setEmailSubject] = useState('');
  const [emailMessage, setEmailMessage] = useState('');

  // Create / edit lead modal
  const [leadOpen, setLeadOpen] = useState(false);
  const [editing, setEditing] = useState<Lead | null>(null);
  const [title, setTitle] = useState('');
  const [contactId, setContactId] = useState('');
  const [prospectName, setProspectName] = useState('');
  const [prospectPhone, setProspectPhone] = useState('');
  const [prospectEmail, setProspectEmail] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [expectedValue, setExpectedValue] = useState('');
  const [expectedCloseDate, setExpectedCloseDate] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [notes, setNotes] = useState('');

  // Lead sources modal
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [newSourceName, setNewSourceName] = useState('');

  // Lost reason modal
  const [losing, setLosing] = useState<Lead | null>(null);
  const [lostReason, setLostReason] = useState('');

  // Convert won lead modal
  const [converting, setConverting] = useState<Lead | null>(null);
  const [createInvoice, setCreateInvoice] = useState(true);
  const [addVat, setAddVat] = useState(false);
  const [invDesc, setInvDesc] = useState('');

  // CSV import modal
  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [preview, setPreview] = useState<{
    willAdd: number;
    skipped: number;
    rows: Array<{ line: number; title: string; status: string; reason: string | null }>;
  } | null>(null);

  const sumQ = useApi<CrmSummary>('/crm/summary');
  const leadsQ = useApi<{ leads: Lead[] }>('/crm/leads', {
    search: term || undefined,
    sourceId: sourceFilter || undefined,
    stage: stageFilter || undefined,
  });
  const sourcesQ = useApi<{ sources: LeadSource[] }>('/crm/lead-sources');
  const contactsQ = useApi<{ contacts: CrmContact[] }>('/crm/contacts', { limit: 200 });
  const usersQ = useApi<{ members: Array<{ userId: string; name: string }> }>(
    '/org/users',
    undefined,
    { enabled: can('org:user:read') },
  );

  const leads = leadsQ.data?.leads ?? [];
  const sources = sourcesQ.data?.sources ?? [];
  const contacts = contactsQ.data?.contacts ?? [];
  const members = usersQ.data?.members ?? [];
  const canCreate = can('crm:lead:create');
  const canEdit = can('crm:lead:edit');
  const canExport = can('crm:lead:export');

  const openNew = () => {
    setEditing(null);
    setTitle('');
    setContactId('');
    setProspectName('');
    setProspectPhone('');
    setProspectEmail('');
    setSourceId('');
    setExpectedValue('');
    setExpectedCloseDate('');
    setOwnerId('');
    setNotes('');
    setLeadOpen(true);
  };

  const openEdit = (l: Lead) => {
    setEditing(l);
    setTitle(l.title);
    setContactId(l.contactId ?? '');
    setProspectName(l.contactId ? '' : l.name);
    setProspectPhone(l.contactId ? '' : (l.phone ?? ''));
    setProspectEmail(l.contactId ? '' : (l.email ?? ''));
    setSourceId(l.sourceId ?? '');
    setExpectedValue(
      BigInt(l.expectedValue) > 0n ? (Number(l.expectedValue) / 100).toFixed(2) : '',
    );
    setExpectedCloseDate(l.expectedCloseDate ?? '');
    setOwnerId(l.ownerId ?? '');
    setNotes(l.notes ?? '');
    setLeadOpen(true);
  };

  const saveLead = (e: React.FormEvent) => {
    e.preventDefault();
    const valKobo = expectedValue.trim() ? (parseNairaToKobo(expectedValue) ?? 0n) : 0n;
    const body = {
      title: title.trim(),
      contactId: contactId || null,
      prospectName: contactId ? undefined : prospectName.trim() || undefined,
      prospectPhone: contactId ? undefined : prospectPhone.trim() || undefined,
      prospectEmail: contactId ? undefined : prospectEmail.trim() || undefined,
      sourceId: sourceId || null,
      expectedValue: valKobo.toString(),
      expectedCloseDate: expectedCloseDate || null,
      ownerId: ownerId || null,
      notes: notes.trim() || undefined,
    };
    void s.run(async () => {
      if (editing) {
        await api(`/crm/leads/${editing.id}`, { method: 'PATCH', body });
        toast('Lead updated');
      } else {
        await api('/crm/leads', { method: 'POST', body });
        toast('Lead created');
      }
      setLeadOpen(false);
      await qc.invalidateQueries();
    });
  };

  const moveStage = (l: Lead, stage: Stage) => {
    if (l.stage === stage || l.convertedAt) return;
    if (stage === 'lost') {
      setLosing(l);
      setLostReason('');
      return;
    }
    void s.run(async () => {
      await api(`/crm/leads/${l.id}/stage`, { method: 'POST', body: { stage } });
      toast(`Moved to ${stage}`);
      await qc.invalidateQueries();
    });
  };

  const confirmLost = (e: React.FormEvent) => {
    e.preventDefault();
    if (!losing) return;
    void s.run(async () => {
      await api(`/crm/leads/${losing.id}/stage`, {
        method: 'POST',
        body: { stage: 'lost', lostReason: lostReason.trim() },
      });
      toast('Lead marked as lost');
      setLosing(null);
      await qc.invalidateQueries();
    });
  };

  const confirmConvert = (e: React.FormEvent) => {
    e.preventDefault();
    if (!converting) return;
    void s.run(async () => {
      const res = await api<{ contactId: string; invoiceId: string | null }>(
        `/crm/leads/${converting.id}/convert`,
        {
          method: 'POST',
          body: {
            createInvoice,
            description: invDesc.trim() || undefined,
            taxRateBp: addVat ? 750 : 0,
          },
        },
      );
      toast(res.invoiceId ? 'Converted to customer and draft invoice' : 'Converted to customer');
      setConverting(null);
      await qc.invalidateQueries();
      if (res.invoiceId) router.push(`/accounting/invoices/${res.invoiceId}`);
    });
  };

  const openEmail = (l: Lead) => {
    s.clear();
    setEmailing(l);
    setEmailSubject(l.title);
    setEmailMessage('');
  };

  const sendLeadEmail = (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailing) return;
    void s.run(async () => {
      await api(`/crm/leads/${emailing.id}/email`, {
        method: 'POST',
        body: { subject: emailSubject.trim(), message: emailMessage.trim() },
      });
      toast(`E-mail sent to ${emailing.email}`);
      setEmailing(null);
      setEmailSubject('');
      setEmailMessage('');
      await qc.invalidateQueries();
    });
  };

  const addSource = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/crm/lead-sources', { method: 'POST', body: { name: newSourceName.trim() } });
      toast('Lead source added');
      setNewSourceName('');
      await qc.invalidateQueries();
    });
  };

  const onCsvFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(String(reader.result ?? ''));
      setPreview(null);
    };
    reader.readAsText(file);
  };

  const exportCsv = () =>
    void s.run(async () => {
      const f = await apiFile('/crm/leads/export');
      saveFile(f.blob, f.fileName);
    });

  const runImport = (commit: boolean) =>
    void s.run(async () => {
      const res = await api<{
        imported: number;
        willAdd: number;
        skipped: number;
        rows: Array<{ line: number; title: string; status: string; reason: string | null }>;
      }>('/crm/leads/import', { method: 'POST', body: { csv: csvText, commit } });
      if (!commit) {
        setPreview({ willAdd: res.willAdd, skipped: res.skipped, rows: res.rows });
      } else {
        toast(`Imported ${res.imported} lead${res.imported === 1 ? '' : 's'}`);
        setImportOpen(false);
        setCsvText('');
        setPreview(null);
        await qc.invalidateQueries();
      }
    });

  return (
    <>
      <PageHead
        title="Sales pipeline"
        sub="Track leads from first enquiry to won deal, and convert won leads into customers and draft invoices."
        actions={
          <div className="actions">
            {canExport && (
              <Button allowReadOnly variant="secondary" loading={s.pending} onClick={exportCsv}>
                <Icon name="download" size="sm" /> Export CSV
              </Button>
            )}
            {canCreate && (
              <>
                <Button variant="secondary" onClick={() => setSourcesOpen(true)}>
                  Sources
                </Button>
                <Button variant="secondary" onClick={() => setImportOpen(true)}>
                  Import CSV
                </Button>
                <Button onClick={openNew}>
                  <Icon name="plus" size="sm" /> New lead
                </Button>
              </>
            )}
          </div>
        }
      />

      {s.message && <Alert tone="danger">{s.message}</Alert>}

      <div className="stats">
        <Stat icon="user-check" label="Open leads" value={String(sumQ.data?.openLeads ?? 0)} />
        <Stat
          icon="trending-up"
          label="Open pipeline"
          value={<Money kobo={sumQ.data?.openValue ?? '0'} />}
        />
        <Stat
          icon="circle-check"
          label="Won this month"
          value={String(sumQ.data?.wonThisMonth ?? 0)}
        />
        <Stat
          icon="triangle-alert"
          label="Overdue activities"
          value={String(sumQ.data?.overdueActivities ?? 0)}
        />
      </div>

      <Card>
        <div className="toolbar">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder="Search title or prospect..."
          />
          <SelectField
            label="Pipeline stage"
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value as '' | Stage)}
          >
            <option value="">All stages</option>
            {STAGES.map((st) => (
              <option key={st.key} value={st.key}>
                {st.label}
              </option>
            ))}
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
          <div className="toolbar-end actions">
            <Button
              allowReadOnly
              small
              variant={view === 'kanban' ? 'primary' : 'secondary'}
              onClick={() => setView('kanban')}
            >
              Kanban
            </Button>
            <Button
              allowReadOnly
              small
              variant={view === 'list' ? 'primary' : 'secondary'}
              onClick={() => setView('list')}
            >
              List
            </Button>
          </div>
        </div>

        {leadsQ.isPending ? (
          <Skeleton lines={6} />
        ) : leadsQ.isError ? (
          <Alert tone="danger">{leadsQ.error.message}</Alert>
        ) : leads.length === 0 ? (
          <EmptyState icon="handshake" title="No leads yet">
            Add your first lead or import a CSV spreadsheet to start tracking your pipeline.
          </EmptyState>
        ) : view === 'kanban' ? (
          <div className="kanban stack">
            {(stageFilter ? STAGES.filter((st) => st.key === stageFilter) : STAGES).map((st) => {
              const col = leads.filter((l) => l.stage === st.key);
              const colTotal = col.reduce((sum, l) => sum + BigInt(l.expectedValue), 0n);
              return (
                <div
                  key={st.key}
                  className="kanban-col"
                  data-over={overStage === st.key ? 'true' : undefined}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setOverStage(st.key);
                  }}
                  onDragLeave={() => setOverStage(null)}
                  onDrop={() => {
                    setOverStage(null);
                    const found = leads.find((x) => x.id === dragId);
                    setDragId(null);
                    if (found && canEdit) moveStage(found, st.key);
                  }}
                >
                  <div className="kanban-head">
                    <h3>
                      {st.label} ({col.length})
                    </h3>
                    <span className="kanban-total">
                      <Money kobo={colTotal} />
                    </span>
                  </div>
                  {col.map((l) => (
                    <div
                      key={l.id}
                      className="kanban-card"
                      draggable={canEdit && !l.convertedAt}
                      onDragStart={() => setDragId(l.id)}
                    >
                      <strong>{l.title}</strong>
                      <span className="muted">{l.name}</span>
                      <div className="kanban-meta">
                        <span>
                          <Money kobo={l.expectedValue} />
                        </span>
                        {l.sourceName && <span>{l.sourceName}</span>}
                        {l.expectedCloseDate && <span>Close {showDate(l.expectedCloseDate)}</span>}
                      </div>
                      {l.lostReason && <span className="muted">Lost: {l.lostReason}</span>}
                      <div className="kanban-actions">
                        {canEdit && !l.convertedAt && (
                          <>
                            <select
                              className="select kanban-stage-select"
                              aria-label={`Move ${l.title} to stage`}
                              value={l.stage}
                              onChange={(e) => moveStage(l, e.target.value as Stage)}
                            >
                              {STAGES.map((opt) => (
                                <option key={opt.key} value={opt.key}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                            <Button small variant="ghost" onClick={() => openEdit(l)}>
                              Edit
                            </Button>
                            {l.email && (
                              <Button
                                small
                                variant="secondary"
                                aria-label={`Email ${l.name}`}
                                onClick={() => openEmail(l)}
                              >
                                <Icon name="mail" size="sm" /> Email
                              </Button>
                            )}
                          </>
                        )}
                        {canEdit && l.stage === 'won' && !l.convertedAt && (
                          <Button
                            small
                            onClick={() => {
                              setConverting(l);
                              setCreateInvoice(BigInt(l.expectedValue) > 0n);
                              setInvDesc(l.title);
                            }}
                          >
                            Convert
                          </Button>
                        )}
                        {l.convertedInvoiceId && (
                          <Link
                            href={`/accounting/invoices/${l.convertedInvoiceId}`}
                            className="btn btn-sm btn-secondary"
                          >
                            View invoice
                          </Link>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Lead</th>
                  <th>Source</th>
                  <th>Stage</th>
                  <th className="num-col">Expected value</th>
                  <th>Close date</th>
                  <th>Owner</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {leads.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <strong>{l.title}</strong>
                      <div className="muted">
                        {l.name}
                        {l.phoneE164 ? ` · ${l.phoneE164}` : ''}
                      </div>
                    </td>
                    <td>{l.sourceName ?? '—'}</td>
                    <td>
                      {canEdit && !l.convertedAt ? (
                        <select
                          className="select"
                          aria-label={`Stage for ${l.title}`}
                          value={l.stage}
                          onChange={(e) => moveStage(l, e.target.value as Stage)}
                        >
                          {STAGES.map((st) => (
                            <option key={st.key} value={st.key}>
                              {st.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <Badge tone={STAGE_TONE[l.stage]}>{l.stage}</Badge>
                      )}
                    </td>
                    <td className="num-col">
                      <Money kobo={l.expectedValue} />
                    </td>
                    <td>{l.expectedCloseDate ? showDate(l.expectedCloseDate) : '—'}</td>
                    <td>{l.ownerName ?? '—'}</td>
                    <td className="num-col">
                      <div className="actions">
                        {canEdit && !l.convertedAt && (
                          <Button small variant="ghost" onClick={() => openEdit(l)}>
                            Edit
                          </Button>
                        )}
                        {canEdit && l.email && (
                          <Button
                            small
                            variant="secondary"
                            aria-label={`Email ${l.name}`}
                            onClick={() => openEmail(l)}
                          >
                            <Icon name="mail" size="sm" /> Email
                          </Button>
                        )}
                        {canEdit && l.stage === 'won' && !l.convertedAt && (
                          <Button
                            small
                            onClick={() => {
                              setConverting(l);
                              setCreateInvoice(BigInt(l.expectedValue) > 0n);
                              setInvDesc(l.title);
                            }}
                          >
                            Convert
                          </Button>
                        )}
                        {l.convertedInvoiceId && (
                          <Link
                            href={`/accounting/invoices/${l.convertedInvoiceId}`}
                            className="btn btn-sm btn-secondary"
                          >
                            Invoice
                          </Link>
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
        open={leadOpen}
        onClose={() => setLeadOpen(false)}
        title={editing ? 'Edit lead' : 'New lead'}
        error={s.message}
      >
        <form onSubmit={saveLead}>
          <div className="form-grid">
            <div className="full">
              <TextField
                label="Lead title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Q1 Wholesale Supply"
                required
              />
            </div>
            <div className="full">
              <SelectField
                label="Existing contact (optional)"
                value={contactId}
                onChange={(e) => setContactId(e.target.value)}
              >
                <option value="">New prospect (enter details below)</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </SelectField>
            </div>
            {!contactId && (
              <>
                <TextField
                  label="Prospect name"
                  value={prospectName}
                  onChange={(e) => setProspectName(e.target.value)}
                  required
                />
                <TextField
                  label="Phone"
                  value={prospectPhone}
                  onChange={(e) => setProspectPhone(e.target.value)}
                  placeholder="0803 123 4567"
                />
                <div className="full">
                  <TextField
                    label="Email"
                    type="email"
                    value={prospectEmail}
                    onChange={(e) => setProspectEmail(e.target.value)}
                  />
                </div>
              </>
            )}
            <SelectField
              label="Lead source"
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
            <TextField
              label="Expected value (NGN)"
              value={expectedValue}
              onChange={(e) => setExpectedValue(e.target.value)}
              placeholder="250000.00"
            />
            <TextField
              label="Expected close date"
              type="date"
              value={expectedCloseDate}
              onChange={(e) => setExpectedCloseDate(e.target.value)}
            />
            {members.length > 0 && (
              <SelectField
                label="Owner"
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
            <TextField label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setLeadOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save lead
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={emailing !== null}
        onClose={() => {
          setEmailing(null);
          s.clear();
        }}
        title={emailing ? `Email ${emailing.name}` : 'Email lead'}
        sub={emailing?.email ? `To: ${emailing.email}` : undefined}
        error={s.message}
      >
        <form onSubmit={sendLeadEmail}>
          <div className="form-grid">
            <div className="full">
              <TextField
                label="Subject"
                value={emailSubject}
                onChange={(e) => setEmailSubject(e.target.value)}
                placeholder="e.g. Follow-up on your enquiry"
                required
              />
            </div>
            <div className="full">
              <TextAreaField
                label="Message"
                rows={6}
                value={emailMessage}
                onChange={(e) => setEmailMessage(e.target.value)}
                placeholder="Write your message to this lead…"
                required
              />
            </div>
          </div>
          <div className="form-actions">
            <Button
              allowReadOnly
              type="button"
              variant="ghost"
              onClick={() => {
                setEmailing(null);
                s.clear();
              }}
            >
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              <Icon name="send" size="sm" /> Send e-mail
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={losing !== null}
        onClose={() => setLosing(null)}
        title="Mark lead as lost"
        error={s.message}
      >
        <form onSubmit={confirmLost}>
          <TextField
            label="Why was this lead lost?"
            value={lostReason}
            onChange={(e) => setLostReason(e.target.value)}
            placeholder="e.g. Budget constraints or chose competitor"
            required
          />
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setLosing(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={s.pending}>
              Mark lost
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={converting !== null}
        onClose={() => setConverting(null)}
        title="Convert won lead"
        error={s.message}
      >
        {converting && (
          <form onSubmit={confirmConvert}>
            <p className="muted">
              Converts <strong>{converting.name}</strong> into a customer in Accounting.
            </p>
            <div className="stack">
              <label className="check">
                <input
                  type="checkbox"
                  checked={createInvoice}
                  onChange={(e) => setCreateInvoice(e.target.checked)}
                />{' '}
                Also create a draft invoice for <Money kobo={converting.expectedValue} />
              </label>
              {createInvoice && (
                <>
                  <TextField
                    label="Invoice line description"
                    value={invDesc}
                    onChange={(e) => setInvDesc(e.target.value)}
                    required
                  />
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={addVat}
                      onChange={(e) => setAddVat(e.target.checked)}
                    />{' '}
                    Add 7.5% VAT on top of expected value
                  </label>
                </>
              )}
            </div>
            <div className="form-actions">
              <Button
                allowReadOnly
                type="button"
                variant="ghost"
                onClick={() => setConverting(null)}
              >
                Cancel
              </Button>
              <Button type="submit" loading={s.pending}>
                Convert lead
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={sourcesOpen}
        onClose={() => setSourcesOpen(false)}
        title="Lead sources"
        error={s.message}
      >
        <div className="stack">
          <div className="tag-list">
            {sources.map((src) => (
              <Badge key={src.id} tone="neutral">
                {src.name} ({src.leads})
              </Badge>
            ))}
          </div>
          <form onSubmit={addSource} className="toolbar">
            <TextField
              label="New source name"
              value={newSourceName}
              onChange={(e) => setNewSourceName(e.target.value)}
              placeholder="e.g. Trade fair"
              required
            />
            <Button type="submit" loading={s.pending}>
              Add source
            </Button>
          </form>
        </div>
      </Modal>

      <Modal
        open={importOpen}
        onClose={() => {
          setImportOpen(false);
          setPreview(null);
        }}
        title="Import leads (CSV)"
        wide
        error={s.message}
      >
        <CsvTemplate {...TEMPLATES.leads} />
        <div className="field">
          <label className="label" htmlFor="leads-csv-file">
            Upload CSV file
          </label>
          <input id="leads-csv-file" type="file" accept=".csv,text/csv" onChange={onCsvFile} />
        </div>
        <textarea
          className="textarea"
          rows={5}
          value={csvText}
          onChange={(e) => {
            setCsvText(e.target.value);
            setPreview(null);
          }}
          placeholder={
            'Title,Name,Phone,Source,Stage,Value\nShop fit-out,Amina Stores,08031234567,Referral,qualified,1500000'
          }
        />
        {preview && (
          <>
            <Alert tone={preview.skipped > 0 ? 'warning' : 'info'}>
              Ready to add <strong>{preview.willAdd}</strong> lead(s); {preview.skipped} skipped.
            </Alert>
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Line</th>
                    <th>Title</th>
                    <th>Status</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.slice(0, 50).map((r) => (
                    <tr key={r.line}>
                      <td>{r.line}</td>
                      <td>{r.title || '—'}</td>
                      <td>
                        <Badge tone={r.status === 'ok' ? 'success' : 'danger'}>{r.status}</Badge>
                      </td>
                      <td>{r.reason ?? 'Ready'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <div className="form-actions">
          <Button
            type="button"
            variant="secondary"
            disabled={!csvText.trim() || s.pending}
            onClick={() => runImport(false)}
          >
            Preview
          </Button>
          <Button
            type="button"
            disabled={!preview || preview.willAdd === 0 || s.pending}
            loading={s.pending}
            onClick={() => runImport(true)}
          >
            Import {preview?.willAdd ?? 0} leads
          </Button>
        </div>
      </Modal>
    </>
  );
}
