'use client';
import { Button, Icon, SelectField, TextField, useToast } from '@barakah/ui';
import { useCallback, useEffect, useState } from 'react';
import { act, ApiError, get } from '@/lib/api';
import type { Filters } from '@/lib/companies';

interface View {
  id: string;
  name: string;
  filters: Record<string, string>;
}

/** A person's own saved filters: pick one to apply it, save the current ones under a name, delete one. Private to them. */
export function SavedViews({ filters, apply }: { filters: Filters; apply: (f: Filters) => void }) {
  const toast = useToast();
  const [views, setViews] = useState<View[]>([]);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [picked, setPicked] = useState('');

  const load = useCallback(
    () =>
      get<{ views: View[] }>('/admin/saved-views')
        .then((r) => setViews(r.views))
        .catch(() => setViews([])),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const current = Object.fromEntries(
    Object.entries(filters).filter(([k, v]) => v && k !== 'search') as Array<[string, string]>,
  );
  const searchTerm = filters.search ? { search: filters.search } : {};

  async function save() {
    try {
      await act('POST', '/admin/saved-views', { name, filters: { ...current, ...searchTerm } });
      toast('View saved');
      setNaming(false);
      setName('');
      await load();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'The view could not be saved', 'danger');
    }
  }
  async function remove() {
    try {
      await act('DELETE', `/admin/saved-views/${picked}`);
      setPicked('');
      toast('View deleted');
      await load();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'The view could not be deleted', 'danger');
    }
  }

  return (
    <div className="toolbar">
      <SelectField
        label="My saved views"
        value={picked}
        onChange={(e) => {
          setPicked(e.target.value);
          const v = views.find((x) => x.id === e.target.value);
          if (v) apply(v.filters as Filters);
        }}
      >
        <option value="">{views.length ? 'Choose a view' : 'None saved yet'}</option>
        {views.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
          </option>
        ))}
      </SelectField>
      {picked && (
        <Button type="button" variant="ghost" onClick={() => void remove()}>
          <Icon name="trash-2" size="sm" /> Delete view
        </Button>
      )}
      {naming ? (
        <>
          <TextField
            label="Name this view"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
          />
          <Button type="button" disabled={!name.trim()} onClick={() => void save()}>
            Save
          </Button>
          <Button type="button" variant="ghost" onClick={() => setNaming(false)}>
            Cancel
          </Button>
        </>
      ) : (
        <Button type="button" variant="secondary" onClick={() => setNaming(true)}>
          <Icon name="bookmark" size="sm" /> Save this view
        </Button>
      )}
    </div>
  );
}
