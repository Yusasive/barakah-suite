'use client';

import { SelectField } from '@barakah/ui';
import { useEffect, useState } from 'react';
import { get } from '@/lib/api';

interface CompanyOption {
  id: string;
  name: string;
  plan?: string | null;
}

let cachedCompanies: CompanyOption[] | null = null;
let inflight: Promise<CompanyOption[]> | null = null;

function fetchCompanies(): Promise<CompanyOption[]> {
  if (cachedCompanies) return Promise.resolve(cachedCompanies);
  if (!inflight) {
    inflight = get<{ companies: CompanyOption[] }>('/admin/companies?limit=100&offset=0')
      .then((r) => {
        cachedCompanies = r.companies;
        return r.companies;
      })
      .catch(() => [])
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

export function CompanySelect({
  label = 'Company',
  value,
  onChange,
  required,
  emptyLabel = 'Select a company…',
}: {
  label?: string;
  value: string;
  onChange: (companyId: string) => void;
  required?: boolean;
  emptyLabel?: string;
}) {
  const [options, setOptions] = useState<CompanyOption[]>(cachedCompanies ?? []);

  useEffect(() => {
    let alive = true;
    void fetchCompanies().then((list) => {
      if (alive) setOptions(list);
    });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <SelectField
      label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      required={required}
    >
      <option value="">{emptyLabel}</option>
      {options.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
          {c.plan ? ` (${c.plan})` : ''}
        </option>
      ))}
    </SelectField>
  );
}
