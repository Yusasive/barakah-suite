'use client';
import { Alert, Badge, Button, Card, Icon, TextField, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { ContactLocation } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

interface Draft {
  label: string;
  address: string;
  phone: string;
  contactPerson: string;
}
const empty: Draft = { label: '', address: '', phone: '', contactPerson: '' };

/**
 * A customer's or supplier's other sites (branches, warehouses, offices). One contact with many locations, so each site is not
 * registered as a separate customer: invoices and waybills are addressed to the site chosen, and the balance stays in one place.
 */
export function ContactLocations({
  contactId,
  name,
  bare = false,
}: {
  contactId: string;
  name: string;
  /** Without the card around it, for use inside a modal. */
  bare?: boolean;
}) {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const canEdit = can('accounting:contact:edit');
  const q = useApi<{ locations: ContactLocation[] }>(
    `/accounting/contacts/${contactId}/locations`,
    { all: 'true' },
  );
  const [editing, setEditing] = useState<ContactLocation | 'new' | null>(null);
  const [f, setF] = useState<Draft>(empty);
  const s = useSubmit();

  const start = (l: ContactLocation | 'new') => {
    s.clear();
    setEditing(l);
    setF(
      l === 'new'
        ? empty
        : {
            label: l.label,
            address: l.address ?? '',
            phone: l.phone ?? '',
            contactPerson: l.contactPerson ?? '',
          },
    );
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    void s.run(async () => {
      const body = {
        label: f.label.trim(),
        address: f.address.trim(),
        phone: f.phone.trim(),
        contactPerson: f.contactPerson.trim(),
      };
      if (editing === 'new')
        await api(`/accounting/contacts/${contactId}/locations`, { method: 'POST', body });
      else
        await api(`/accounting/contacts/${contactId}/locations/${editing.id}`, {
          method: 'PATCH',
          body,
        });
      await qc.invalidateQueries();
      toast(editing === 'new' ? 'Location added' : 'Location saved');
      setEditing(null);
    });
  };
  const toggle = (l: ContactLocation) =>
    void s.run(async () => {
      await api(`/accounting/contacts/${contactId}/locations/${l.id}`, {
        method: 'PATCH',
        body: { isActive: !l.isActive },
      });
      await qc.invalidateQueries();
    });

  const list = q.data?.locations ?? [];
  const body = (
    <>
      <div className="card-head">
        <div>
          <h2>Locations</h2>
          <p className="muted small">
            {name}’s other sites. Invoices and waybills can be addressed to any of them, without
            adding each site as a separate contact.
          </p>
        </div>
        {canEdit && editing === null && (
          <Button small variant="secondary" onClick={() => start('new')}>
            <Icon name="plus" size="sm" /> Add location
          </Button>
        )}
      </div>
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      {editing !== null && (
        <form className="location-form" onSubmit={save}>
          <div className="form-grid">
            <TextField
              label="Location name"
              value={f.label}
              onChange={(e) => setF({ ...f, label: e.target.value })}
              placeholder="e.g. Ikeja warehouse"
              required
              maxLength={120}
            />
            <TextField
              label="Contact person"
              value={f.contactPerson}
              onChange={(e) => setF({ ...f, contactPerson: e.target.value })}
            />
            <div className="full">
              <TextField
                label="Address"
                value={f.address}
                onChange={(e) => setF({ ...f, address: e.target.value })}
              />
            </div>
            <TextField
              label="Phone"
              value={f.phone}
              onChange={(e) => setF({ ...f, phone: e.target.value })}
            />
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              {editing === 'new' ? 'Add location' : 'Save location'}
            </Button>
          </div>
        </form>
      )}
      {list.length === 0 && editing === null ? (
        <p className="muted small">No other locations. The main address is used.</p>
      ) : (
        list.length > 0 && (
          <ul className="location-list">
            {list.map((l) => (
              <li key={l.id}>
                <span>
                  <strong>{l.label}</strong>{' '}
                  {!l.isActive && <Badge tone="neutral">Not in use</Badge>}
                  <span className="muted small block-line">
                    {[l.address, l.contactPerson, l.phone].filter(Boolean).join(' · ') ||
                      'No address'}
                  </span>
                </span>
                {canEdit && (
                  <span className="actions">
                    <Button small variant="ghost" onClick={() => start(l)}>
                      Edit
                    </Button>
                    <Button small variant="ghost" onClick={() => toggle(l)}>
                      {l.isActive ? 'Stop using' : 'Use again'}
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )
      )}
    </>
  );
  return bare ? <section className="stack">{body}</section> : <Card>{body}</Card>;
}
