import { expandPermissions } from '@barakah/contracts';

/** The permission catalogue as a person reads it: grouped by area, then thing, with the actions each thing allows. */
export interface PermGroup {
  module: string;
  resources: Array<{ key: string; label: string; actions: string[] }>;
}
const ORDER = ['read', 'create', 'edit', 'delete', 'approve', 'export'];
const title = (s: string) => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export function groupPermissions(all: readonly string[]): PermGroup[] {
  const byModule = new Map<string, Map<string, string[]>>();
  for (const p of all) {
    const [m, r, a] = p.split(':') as [string, string, string];
    const res = byModule.get(m) ?? new Map<string, string[]>();
    res.set(r, [...(res.get(r) ?? []), a]);
    byModule.set(m, res);
  }
  return [...byModule.entries()].map(([module, res]) => ({
    module: title(module),
    resources: [...res.entries()].map(([r, actions]) => ({
      key: `${module}:${r}`,
      label: title(r),
      actions: [...actions].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)),
    })),
  }));
}

/** Grants such as accounting:*:read or *:*:* become the individual permissions they stand for. */
export const expandGrants = (grants: string[]): Set<string> => expandPermissions(grants);
