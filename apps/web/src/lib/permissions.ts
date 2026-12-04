import { expandPermissions } from '@barakah/contracts';

export interface PermGroup {
  key: string;
  module: string;
  resources: Array<{ key: string; label: string; actions: string[] }>;
}
const ORDER = ['read', 'create', 'edit', 'delete', 'approve', 'export'];
const ACRONYMS: Record<string, string> = { crm: 'CRM', hr: 'HR', kyc: 'KYC' };
const title = (s: string) =>
  ACRONYMS[s] ?? s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export function groupPermissions(all: readonly string[]): PermGroup[] {
  const byModule = new Map<string, Map<string, string[]>>();
  for (const p of all) {
    const [m, r, a] = p.split(':') as [string, string, string];
    const res = byModule.get(m) ?? new Map<string, string[]>();
    res.set(r, [...(res.get(r) ?? []), a]);
    byModule.set(m, res);
  }
  return [...byModule.entries()].map(([module, res]) => ({
    key: module,
    module: title(module),
    resources: [...res.entries()].map(([r, actions]) => ({
      key: `${module}:${r}`,
      label: title(r),
      actions: [...actions].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)),
    })),
  }));
}

export const AVAILABLE_MODULES: ReadonlySet<string> = new Set([
  'accounting',
  'billing',
  'dashboard',
  'org',
  'reports',
]);

export const expandGrants = (grants: string[]): Set<string> => expandPermissions(grants);
