'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHead,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { PartyCell, SearchBox } from '@/components/list-kit';
import { api, apiFile, saveFile } from '@/lib/api';
import type { CrmContact } from '@/lib/crm-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useDebounced } from '@/lib/use-debounced';
import { useSubmit } from '@/lib/use-submit';
import { CsvTemplate, TEMPLATES } from '@/components/csv-template';

export default function CrmContactsPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const [typeFilter, setTypeFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<CrmContact | null>(null);
  const [name, setName] = useState('');
  const [contactType, setContactType] = useState<'person' | 'company'>('company');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [notes, setNotes] = useState('');
  const [isCustomer, setIsCustomer] = useState(true);
  const [isSupplier, setIsSupplier] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [preview, setPreview] = useState<{
    willAdd: number;
    skipped: number;
    rows: Array<{ line: number; name: string | null; status: string; reason: string | null }>;
  } | null>(null);

  const q = useApi<{ contacts: CrmContact[] }>('/crm/contacts', {
    search: term || undefined,
    contactType: typeFilter || undefined,
    tag: tagFilter.trim() || undefined,
    limit: 200,
  });
  const usersQ = useApi<{ members: Array<{ userId: string; name: string }> }>(
    '/org/users',
    undefined,
    { enabled: can('org:user:read') },
  );

  const contacts = q.data?.contacts ?? [];
  const members = usersQ.data?.members ?? [];
  const canCreate = can('crm:contact:create');
  const canEdit = can('crm:contact:edit');
  const canExport = can('crm:contact:export');

  const openNew = () => {
    setEditing(null);
    setName('');
    setContactType('company');
    setContactPerson('');
    setPhone('');
    setEmail('');
    setAddress('');
    setTagsText('');
    setOwnerId('');
    setNotes('');
    setIsCustomer(true);
    setIsSupplier(false);
    setOpen(true);
  };

  const openEdit = (c: CrmContact) => {
    setEditing(c);
    setName(c.name);
    setContactType(c.contactType);
    setContactPerson(c.contactPerson ?? '');
    setPhone(c.phone ?? '');
    setEmail(c.email ?? '');
    setAddress(c.address ?? '');
    setTagsText(c.tags.join(', '));
    setOwnerId(c.ownerId ?? '');
    setNotes(c.notes ?? '');
    setIsCustomer(c.isCustomer);
    setIsSupplier(c.isSupplier);
    setOpen(true);
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const tags = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const body = {
      name: name.trim(),
      contactType,
      contactPerson: contactPerson.trim() || undefined,
      phone: phone.trim() || undefined,
      email: email.trim() || undefined,
      address: address.trim() || undefined,
      tags,
      ownerId: ownerId || null,
      notes: notes.trim() || null,
      isCustomer,
      isSupplier,
    };
    void s.run(async () => {
      if (editing) {
        await api(`/crm/contacts/${editing.id}`, { method: 'PATCH', body });
        toast('Contact updated');
      } else {
        await api('/crm/contacts', { method: 'POST', body });
        toast('Contact created');
      }
      setOpen(false);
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
      const f = await apiFile('/crm/contacts/export');
      saveFile(f.blob, f.fileName);
    });

  const runImport = (commit: boolean) =>
    void s.run(async () => {
      const res = await api<{
        willAdd: number;
        skipped: number;
        rows: Array<{ line: number; name: string | null; status: string; reason: string | null }>;
      }>('/crm/contacts/import', { method: 'POST', body: { csv: csvText, commit } });
      if (!commit) {
        setPreview(res);
      } else {
        toast(`Imported ${res.willAdd} contact${res.willAdd === 1 ? '' : 's'}`);
        setImportOpen(false);
        setCsvText('');
        setPreview(null);
        await qc.invalidateQueries();
      }
    });

  return (
    <>
      <PageHead
        title="Contacts"
        sub="One unified directory shared across CRM and Accounting. Phone numbers are normalised to international E.164 format."
        actions={
          <div className="actions">
            {canExport && (
              <Button allowReadOnly variant="secondary" loading={s.pending} onClick={exportCsv}>
                <Icon name="download" size="sm" /> Export CSV
              </Button>
            )}
            {canCreate && (
              <>
                <Button variant="secondary" onClick={() => setImportOpen(true)}>
                  Import CSV
                </Button>
                <Button onClick={openNew}>
                  <Icon name="plus" size="sm" /> New contact
                </Button>
              </>
            )}
          </div>
        }
      />

      {s.message && <Alert tone="danger">{s.message}</Alert>}

      <Card>
        <div className="toolbar">
          <SearchBox value={search} onChange={setSearch} placeholder="Name, phone or email..." />
          <SelectField
            label="Type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
          >
            <option value="">All types</option>
            <option value="company">Company</option>
            <option value="person">Person</option>
          </SelectField>
          <TextField
            label="Tag"
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            placeholder="e.g. vip"
          />
        </div>

        {q.isPending ? (
          <Skeleton lines={5} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : contacts.length === 0 ? (
          <EmptyState icon="users" title="No contacts found">
            Create a contact or import your customer list from CSV.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Contact</th>
                  <th>Type</th>
                  <th>Phone (E.164)</th>
                  <th>Role</th>
                  <th>Tags</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {contacts.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <PartyCell name={c.name} />
                      {c.email && <div className="muted">{c.email}</div>}
                    </td>
                    <td>{c.contactType}</td>
                    <td className="mono">{c.phoneE164 ?? c.phone ?? '—'}</td>
                    <td>
                      <div className="tag-list">
                        {c.isCustomer && <Badge tone="info">Customer</Badge>}
                        {c.isSupplier && <Badge tone="neutral">Supplier</Badge>}
                      </div>
                    </td>
                    <td>
                      <div className="tag-list">
                        {c.tags.map((t) => (
                          <Badge key={t} tone="neutral">
                            {t}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td className="num-col">
                      {canEdit && (
                        <Button small variant="ghost" onClick={() => openEdit(c)}>
                          Edit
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

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? 'Edit contact' : 'New contact'}
        error={s.message}
      >
        <form onSubmit={save}>
          <div className="form-grid">
            <TextField
              label="Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
            <SelectField
              label="Type"
              value={contactType}
              onChange={(e) => setContactType(e.target.value as 'person' | 'company')}
            >
              <option value="company">Company</option>
              <option value="person">Person</option>
            </SelectField>
            <TextField
              label="Phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0803 123 4567"
            />
            <TextField
              label="Email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <TextField
              label="Contact person"
              value={contactPerson}
              onChange={(e) => setContactPerson(e.target.value)}
            />
            <TextField
              label="Tags (comma-separated)"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="vip, wholesale, lagos"
            />
            {members.length > 0 && (
              <SelectField
                label="Owner"
                value={ownerId}
                onChange={(e) => setOwnerId(e.target.value)}
              >
                <option value="">Unassigned</option>
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name}
                  </option>
                ))}
              </SelectField>
            )}
            <div className="full">
              <TextField
                label="Address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </div>
            <div className="full">
              <TextField label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={isCustomer}
                onChange={(e) => setIsCustomer(e.target.checked)}
              />{' '}
              Customer
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={isSupplier}
                onChange={(e) => setIsSupplier(e.target.checked)}
              />{' '}
              Supplier
            </label>
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save contact
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={importOpen}
        onClose={() => {
          setImportOpen(false);
          setPreview(null);
        }}
        title="Import contacts (CSV)"
        wide
        error={s.message}
      >
        <CsvTemplate {...TEMPLATES.crmContacts} />
        <div className="field">
          <label className="label" htmlFor="contacts-csv-file">
            Upload CSV file
          </label>
          <input id="contacts-csv-file" type="file" accept=".csv,text/csv" onChange={onCsvFile} />
        </div>
        <textarea
          className="input"
          rows={5}
          value={csvText}
          onChange={(e) => {
            setCsvText(e.target.value);
            setPreview(null);
          }}
          placeholder={'Name,Phone,Email\nAmina Stores,08031234567,amina@example.ng'}
        />
        {preview && (
          <>
            <Alert tone={preview.skipped > 0 ? 'warning' : 'info'}>
              Ready to add <strong>{preview.willAdd}</strong>; {preview.skipped} skipped.
            </Alert>
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Line</th>
                    <th>Name</th>
                    <th>Status</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.slice(0, 50).map((r) => (
                    <tr key={r.line}>
                      <td>{r.line}</td>
                      <td>{r.name ?? '—'}</td>
                      <td>
                        <Badge tone={r.status === 'ok' ? 'success' : 'warning'}>{r.status}</Badge>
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
            Import {preview?.willAdd ?? 0} contacts
          </Button>
        </div>
      </Modal>
    </>
  );
}
