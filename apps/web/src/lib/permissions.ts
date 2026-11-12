import { expandPermissions } from '@barakah/contracts';

/** The permission catalogue as a person reads it: grouped by area, then thing, with the actions each thing allows. */
export interface PermGroup {
  /** The module as the API names it (accounting, hr, payroll). */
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

/**
 * The modules that have screens today. The permission catalogue also holds areas for modules planned for later milestones
 * (HR, payroll, inventory, Islamic finance and so on); the role editor leaves those out until their screens exist, but a role
 * keeps every permission it already holds there.
 */
export const AVAILABLE_MODULES: ReadonlySet<string> = new Set([
  'accounting',
  'billing',
  'dashboard',
  'org',
  'reports',
]);

/** Grants such as accounting:*:read or *:*:* become the individual permissions they stand for. */
export const expandGrants = (grants: string[]): Set<string> => expandPermissions(grants);
